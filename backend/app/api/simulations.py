from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from time import perf_counter
from zoneinfo import ZoneInfo

import jwt
from fastapi import APIRouter, HTTPException, Request
from pydantic import ValidationError
from sqlalchemy import select

from app.ai.contracts import (
    LogisticsStrategies,
    PlanningIntent,
    ScenarioHypothesis,
    ScenarioInput,
    ScenarioRun,
    ScenarioNarrationRetry,
    Unavailability,
)
from app.ai.providers import AIProviderError
from app.ai.language import ResponsePreference, prose, response_preference
from app.config import get_settings
from app.api.planning import orchestrator
from app.dependencies import AIWorkflowUser, DBSession
from app.models import Event, ResourceKind
from app.schemas import AssignmentInput, SimulationRequest, SimulationResponse
from app.services.constraints import (
    ConstraintService, canonical_diff, capacity_segments, has_dependency_cycle, impact_for_diff, intervals_overlap,
    unnecessary_assignments, valid_outage_quantity,
)
from app.services.events import owned_event
from app.services.plan_description import alternative_tradeoffs, describe_rules, human_diff, plan_title
from app.services.planning_rules import anchor_rules, merge_rules, rule_ids, rule_room_ids
from app.services.resource_requirements import missing_capabilities, supports_role, unmet_requirements
from app.services.schedule_solver import solve_schedule

router = APIRouter(prefix="/events/{event_id}", tags=["simulation"])
constraints = ConstraintService()
log = logging.getLogger("missionflow.simulation")
NARRATION_AUDIENCE = "missionflow-simulation-narration"


def _has_scenario_input(hypothesis: ScenarioHypothesis) -> bool:
    return bool(hypothesis.changes or hypothesis.unavailability or rule_ids(hypothesis.planning_rules)
                or hypothesis.planning_rules.minimum_room_gap_minutes)


def _reviewed_snapshot(event: Event, hypothesis: ScenarioHypothesis):
    base = constraints.snapshot(event)
    active_rooms = {row.id for row in base.resources.values() if row.kind == ResourceKind.ROOM}
    if rule_ids(hypothesis.planning_rules) - base.activities.keys() or rule_room_ids(hypothesis.planning_rules) - active_rooms:
        raise HTTPException(422, detail="Select existing activities and rooms for the hypothetical rules.")
    for closure in hypothesis.unavailability:
        resource = base.resources.get(closure.resource_id)
        if resource is None:
            raise HTTPException(422, detail="Select an active resource from this event.")
        if not intervals_overlap(base.starts_at, base.ends_at, closure.starts_at, closure.ends_at):
            raise HTTPException(422, detail=f"The outage for {resource.name} must overlap this event.")
        if not valid_outage_quantity(resource, closure):
            raise HTTPException(422, detail=f"Review the unavailable quantity for {resource.name}.")
        if resource.kind == ResourceKind.EQUIPMENT and resource.quantity > 1 and closure.unavailable_quantity is None:
            raise HTTPException(422, detail=f"How many units of {resource.name} are unavailable?")
    for change in hypothesis.changes:
        if "room_id" in change.model_fields_set and change.room_id not in active_rooms:
            raise HTTPException(422, detail="Select an active room from this event.")
        assignment_ids = change.assignment_resource_ids or [row.resource_id for row in change.assignments or ()]
        if any(key not in base.resources or key in active_rooms for key in assignment_ids):
            raise HTTPException(422, detail="Select active staff or equipment from this event for assignments.")
        activity = base.activities.get(change.activity_id)
        model = next((row for row in event.activities if row.id == change.activity_id), None)
        if activity and model and (change.starts_at or change.ends_at):
            start = change.starts_at or activity.starts_at
            end = change.ends_at or activity.ends_at
            if not start or not end or end <= start:
                raise HTTPException(422, detail=f"Supply an ordered start and end for {model.title}.")
            if model.duration_minutes and end - start != timedelta(minutes=model.duration_minutes):
                raise HTTPException(422, detail=f"Keep the original {model.duration_minutes}-minute duration of {model.title}.")
    hypothetical, preflight = constraints.apply_changes(base, hypothesis.changes)
    if any(item.code in {"UNKNOWN_ACTIVITY", "DUPLICATE_CHANGE"} for item in preflight):
        raise HTTPException(422, detail="Select distinct existing activities for the simulation.")
    for change in hypothesis.changes:
        if change.assignments is None and change.assignment_resource_ids is None:
            continue
        activity = hypothetical.activities[change.activity_id]
        for assignment in activity.assignments:
            resource = base.resources[assignment.resource_id]
            if (assignment.units > (1 if resource.kind == ResourceKind.STAFF else resource.quantity)
                or not supports_role(resource, assignment.role)
                or (assignment.required_capability and missing_capabilities([assignment.required_capability], resource.capabilities))):
                raise HTTPException(422, detail=f"Review the role, capability, or quantity assigned to {resource.name} for {activity.title}.")
        missing = unmet_requirements(activity.resource_requirements, activity.assignments, base.resources)
        if missing:
            demands = ", ".join(item for items in missing.values() for item in items)
            raise HTTPException(422, detail=f"The proposed assignments for {activity.title} must still provide {demands}.")
    reviewed = hypothesis.planning_rules
    explicit = reviewed.model_copy(update={"constraints": [row.model_copy(update={"preserve": False}) for row in reviewed.constraints]})
    rules = merge_rules(base.planning_rules, merge_rules(explicit, anchor_rules(event, reviewed)))
    if has_dependency_cycle((edge.predecessor_id, edge.successor_id) for edge in [*base.dependencies, *rules.dependencies]):
        raise HTTPException(422, detail="The hypothetical dependencies create a cycle. Review the required activity order.")
    return base, replace(hypothetical, planning_rules=rules, closures=(*base.closures, *hypothesis.unavailability)), preflight


def _simulation(event, hypothesis: ScenarioHypothesis, snapshots=None) -> SimulationResponse:
    base, hypothetical, preflight = snapshots or _reviewed_snapshot(event, hypothesis)
    result = constraints.validate_snapshot(hypothetical, preflight)
    diff = canonical_diff(event, hypothesis.changes)
    original = constraints.validate_snapshot(base)
    directly_impacted = constraints.validate_snapshot(replace(hypothetical, activities=base.activities))
    prior = [row.model_dump() for row in original.violations]
    affected = {row["activity_id"] for row in diff}
    affected.update(key for item in directly_impacted.violations if item.model_dump() not in prior
                    for key in item.activity_ids)
    return SimulationResponse(
        event_id=event.id,
        base_version=event.version,
        validation=result,
        affected_activity_ids=sorted(affected),
        hypothetical_diff=diff,
    )


def _retain_clarified_facts(previous: ScenarioHypothesis, current: ScenarioHypothesis) -> ScenarioHypothesis:
    outages = {
        (row.resource_id, row.starts_at, row.ends_at, tuple(sorted(row.unit_numbers))): row
        for row in [*previous.unavailability, *current.unavailability]
    }
    changes = {row.activity_id: row.model_dump(exclude_unset=True) for row in previous.changes}
    for row in current.changes:
        changes[row.activity_id] = {**changes.get(row.activity_id, {}), **row.model_dump(exclude_unset=True)}
    try:
        return ScenarioHypothesis.model_validate({
            "changes": list(changes.values()), "unavailability": list(outages.values()),
            "clarification_questions": current.clarification_questions,
            "planning_rules": merge_rules(previous.planning_rules, current.planning_rules),
            "response_preference": current.response_preference,
        })
    except ValidationError:
        return current.model_copy(update={"clarification_questions": [
            "This revision exceeds the scenario limits. Review a smaller set of changes in the original description.",
        ]})


@router.post("/simulate/interpret")
async def interpret_scenario(
    event_id: str, payload: ScenarioInput, db: DBSession, user: AIWorkflowUser, request: Request
):
    event = owned_event(db, event_id, user.id)
    version = event.version
    if payload.base_version is not None and payload.base_version != version:
        _stale()
    hypothesis = await orchestrator(request, "scenario_simulator", event).interpret_scenario(
        event, payload.text, payload.answers,
        payload.previous_hypothesis.response_preference if payload.previous_hypothesis is not None else None,
    )
    # An additive clarification must not discard earlier reviewed windows or rules.
    if payload.answers and not re.search(r"\b(?:replace|instead|remove|ignore)\b|במקום|הסר|בטל", payload.answers[-1], re.I):
        previous = payload.previous_hypothesis
        if previous is None and payload.previous_outages:
            previous = ScenarioHypothesis(unavailability=payload.previous_outages)
        # Validate carried facts against the same owned event before putting them back in review.
        if previous is not None:
            try:
                _reviewed_snapshot(event, previous)
            except HTTPException:
                # The new answer may have corrected the invalid portion of the earlier review.
                pass
            else:
                hypothesis = _retain_clarified_facts(previous, hypothesis)
    if (
        not _has_scenario_input(hypothesis)
        and not hypothesis.clarification_questions
    ):
        hypothesis.clarification_questions = [prose("Which activity or resource changes, and when?", "איזו פעילות או איזה משאב משתנים, ומתי?")]
    try:
        _reviewed_snapshot(event, hypothesis)
    except HTTPException as exc:
        hypothesis.clarification_questions = list(dict.fromkeys([
            *hypothesis.clarification_questions, str(exc.detail),
        ]))[:10]
    _ensure_current(db, event.id, version)
    return {
        "base_version": version,
        "hypothesis": hypothesis.model_dump(mode="json", exclude_none=True),
    }


def _stale():
    raise HTTPException(409, detail={"code": "STALE_SCENARIO", "message": "The event changed. Review the scenario against the new version."})


def _ensure_current(db, event_id, version):
    if db.scalar(select(Event.version).where(Event.id == event_id)) != version:
        _stale()


@router.post("/simulate")
async def simulate(
    event_id: str,
    payload: ScenarioRun | SimulationRequest,
    db: DBSession,
    user: AIWorkflowUser,
    request: Request,
):
    event = owned_event(db, event_id, user.id)
    if isinstance(payload, SimulationRequest):
        rooms = {row.id for row in event.resources if row.is_active and row.kind == ResourceKind.ROOM}
        if any(closure.room_id not in rooms for closure in payload.room_closures):
            raise HTTPException(422, detail="Select an active room from this event for a room closure.")
        result = _simulation(
            event,
            ScenarioHypothesis(
                changes=payload.changes,
                unavailability=[
                    Unavailability(
                        resource_id=closure.room_id,
                        starts_at=closure.starts_at,
                        ends_at=closure.ends_at,
                    )
                    for closure in payload.room_closures
                ],
            ),
        )
        room_ids = {closure.room_id for closure in payload.room_closures}
        for violation in result.validation.violations:
            if violation.code == "RESOURCE_OUTAGE" and room_ids.intersection(violation.resource_ids):
                violation.rule_id = "SIM_ROOM_UNAVAILABLE"
                violation.code = "HYPOTHETICAL_UNAVAILABILITY"
        return result
    if event.version != payload.base_version:
        _stale()
    if payload.hypothesis.clarification_questions or not _has_scenario_input(payload.hypothesis):
        raise HTTPException(422, detail="Clarify the scenario before running it.")
    snapshots = _reviewed_snapshot(event, payload.hypothesis)
    result = _simulation(event, payload.hypothesis, snapshots)
    constraints_input = []
    assignment_overrides = {}
    baseline, hypothetical, _ = snapshots
    for change in payload.hypothesis.changes:
        constraints_input.append(
            {
                "activity_id": change.activity_id,
                "room_id": change.room_id,
                "fixed_start": change.starts_at,
                "fixed_end": change.ends_at,
            }
        )
        if change.assignments is not None:
            assignment_overrides[change.activity_id] = change.assignments
        elif change.assignment_resource_ids is not None:
            former = {
                row.resource_id: row for row in baseline.activities[change.activity_id].assignments
            }
            assignment_overrides[change.activity_id] = [
                AssignmentInput(
                    resource_id=key,
                    units=former[key].units if key in former else 1,
                    role=former[key].role if key in former else "",
                    required_capability=former[key].required_capability if key in former else "",
                )
                for key in change.assignment_resource_ids
            ]
    settings = get_settings()
    alternatives = []
    timer = perf_counter()
    search_status = "NO_IMPACT" if result.validation.feasible and not result.affected_activity_ids else "FEASIBLE"
    search_reason = None
    if not baseline.activities or any(not row.starts_at or not row.ends_at for row in baseline.activities.values()):
        search_status = "MISSING_DATA"
        search_reason = "Schedule the event activities before running a complete recovery simulation."
    elif not result.validation.feasible:
        intent = PlanningIntent.model_validate(merge_rules(payload.hypothesis.planning_rules,
            PlanningIntent(constraints=constraints_input)).model_dump())
        try:
            search = await asyncio.to_thread(
                solve_schedule, event, intent, LogisticsStrategies(),
                closures=tuple(payload.hypothesis.unavailability), assignment_overrides=assignment_overrides,
                limit=3, time_limit=settings.solver_max_seconds, seed=settings.solver_seed,
                impact_weights=settings.ai_impact_weights,
            )
        except RuntimeError:
            search_status = "SEARCH_ERROR"
            search_reason = "The recovery search encountered an error. Run the reviewed scenario again."
        else:
            search_status, search_reason = search.status, search.reason
            for solution in search.solutions:
                candidate, issues = constraints.apply_changes(replace(hypothetical, activities=baseline.activities), solution)
                if not constraints.validate_snapshot(candidate, issues).feasible or unnecessary_assignments(baseline, candidate, assignment_overrides):
                    continue
                if (diff := canonical_diff(event, solution)) and diff not in alternatives:
                    alternatives.append(diff)
            if search_status == "FEASIBLE" and not alternatives:
                search_status = "SEARCH_LIMIT"
                search_reason = "No alternative passed verification within the search budget."
    def impact(diff):
        return impact_for_diff(diff, event, settings.ai_impact_weights, simulation_score=True)

    ranked = [(diff, impact(diff)) for diff in alternatives]
    ranked.sort(key=lambda row: (row[1]["disruption_score"], row[1]["absolute_shift_minutes"],
                                 row[1]["equipment_reassignments"], str(row[0])))
    alternatives = [diff for diff, _ in ranked]
    impacts = [value for _, value in ranked]
    hypothetical_impact = impact(result.hypothetical_diff)
    for value in [*impacts, hypothetical_impact]:
        value["disruption_score"] = round(value["disruption_score"], 2)
        value["absolute_shift_minutes"] = round(value["absolute_shift_minutes"], 2)
    titles = [plan_title(event, diff) for diff in alternatives]
    titles = [f"{title} · Option {idx + 1}" if titles.count(title) > 1 else title for idx, title in enumerate(titles)]
    log.info("trace=%s stage=simulation_solver status=%s elapsed_ms=%d base_version=%d", request.state.request_id,
             search_status, (perf_counter() - timer) * 1000, payload.base_version)
    _ensure_current(db, event.id, payload.base_version)
    explanation = None
    narration_error = None
    retry_token = None
    if search_status in {"FEASIBLE", "NO_IMPACT"}:
        zone = ZoneInfo(event.timezone)
        evidence = {
            "response_preference": payload.hypothesis.response_preference.model_dump(),
            "diff": human_diff(event, result.hypothetical_diff),
            "impact": {
                **hypothetical_impact, "event time zone": event.timezone,
                "reviewed scheduling requirements": describe_rules(event, payload.hypothesis.planning_rules),
                "hypothetical outages": [
                    {"resource": hypothetical.resources[row.resource_id].name,
                     "start": row.starts_at.astimezone(zone).strftime("%d %b %Y %H:%M"),
                     "end": row.ends_at.astimezone(zone).strftime("%d %b %Y %H:%M"),
                     "units unavailable": row.unavailable_quantity, "equipment unit numbers": row.unit_numbers}
                    for row in payload.hypothesis.unavailability
                ],
                "affected activities": [row.title for row in event.activities if row.id in result.affected_activity_ids],
                "violations": [item.message for item in result.validation.violations],
                "alternatives": [{"title": title, "changes": human_diff(event, diff), "metrics": metrics}
                                 for title, (diff, metrics) in zip(titles, ranked, strict=True)],
            },
        }
        try:
            explanation = await _narrate(request, event, evidence)
        except AIProviderError as exc:
            narration_error = exc.code
            retry_token = jwt.encode({"sub": user.id, "event": event.id, "version": payload.base_version,
                                      "aud": NARRATION_AUDIENCE, "exp": datetime.now(UTC) + timedelta(minutes=10),
                                      "evidence": evidence}, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    _ensure_current(db, event.id, payload.base_version)
    return {
        **result.model_dump(mode="json"),
        "alternatives": alternatives,
        "alternative_titles": titles,
        "alternative_impacts": impacts,
        "alternative_tradeoffs": [alternative_tradeoffs(value, impacts[0]) for value in impacts],
        "hypothetical_impact": hypothetical_impact,
        "effective_capacity": {key: capacity_segments(hypothetical.resources[key], hypothetical.starts_at,
                                                       hypothetical.ends_at, hypothetical.closures)
                               for key in sorted({row.resource_id for row in payload.hypothesis.unavailability})},
        "outage_windows": [
            {**row.model_dump(mode="json"), "hypothetical": hypothetical}
            for rows, hypothetical in (
                (baseline.closures, False),
                (payload.hypothesis.unavailability, True),
            )
            for row in rows
        ],
        "search_status": search_status,
        "search_reason": search_reason,
        "explanation": explanation,
        "narration_error": narration_error,
        "narration_retry_token": retry_token,
    }


async def _narrate(request, event, evidence):
    pipeline = orchestrator(request, "scenario_simulator", event)
    response_preference.set(ResponsePreference.model_validate(evidence.get("response_preference") or {}))
    narrative = await pipeline.impact_agent.run(evidence["diff"], evidence["impact"])
    text = " ".join([narrative.summary, *narrative.tradeoffs, *narrative.operational_notes])
    if re.search(r"<[^>]+>|https?://|\[[^]]*\]\(|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|\b(?:room_id|starts_at|ends_at)\b", text, re.I):
        raise AIProviderError("AI_UNGROUNDED_NARRATION", "The explanation contained unsupported references.")
    if re.search(r"\d\s*%", text):
        raise AIProviderError("AI_UNGROUNDED_NARRATION", "The explanation contained an unsupported percentage.")
    if evidence["impact"]["alternatives"]:
        recommendations = re.findall(
            r"\b(?:recommend(?:ed)?(?: (?:plan|alternative) is)?\s+(?:option|alternative)\s+(\d+)"
            r"|(?:option|alternative)\s+(\d+)\s+is\s+(?:the\s+)?recommended)\b",
            text, re.I,
        )
        disproved = re.search(
            r"(?:^|[.!?]\s+)(?:there (?:is|are) )?no (?:verified|feasible|valid|legal) "
            r"(?:options?|plans?|schedules?)(?: (?:exists?|are available))?(?:[.!?]|$)",
            text, re.I,
        )
        if any((first or second).lstrip("0") != "1" for first, second in recommendations) or disproved:
            raise AIProviderError("AI_UNGROUNDED_NARRATION", "The explanation contradicted the verified results.")

    def numbers(value):
        return {Decimal(item) for item in re.findall(r"\d+(?:\.\d+)?", value)}

    if numbers(text) - numbers(str(evidence)):
        raise AIProviderError("AI_UNGROUNDED_NARRATION", "The explanation contained unsupported numbers.")
    return narrative


@router.post("/simulate/narrate")
async def retry_narration(
    event_id: str, payload: ScenarioNarrationRetry, db: DBSession, user: AIWorkflowUser,
    request: Request,
):
    event = owned_event(db, event_id, user.id)
    settings = get_settings()
    try:
        retry = jwt.decode(payload.token, settings.jwt_secret, algorithms=[settings.jwt_algorithm], audience=NARRATION_AUDIENCE)
    except jwt.PyJWTError as exc:
        raise HTTPException(422, detail="The explanation retry expired or is invalid. Run the scenario again.") from exc
    if retry.get("sub") != user.id or retry.get("event") != event.id:
        raise HTTPException(404, detail="Simulation explanation not found.")
    if retry.get("version") != event.version:
        _stale()
    narration = await _narrate(request, event, retry["evidence"])
    _ensure_current(db, event.id, retry["version"])
    return narration
