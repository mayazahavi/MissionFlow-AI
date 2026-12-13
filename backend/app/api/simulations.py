from __future__ import annotations

import asyncio
from dataclasses import replace

from fastapi import APIRouter, HTTPException, Request

from app.ai.contracts import (
    LogisticsStrategies,
    NarrativeInput,
    PlanningIntent,
    ScenarioHypothesis,
    ScenarioRun,
    Unavailability,
)
from app.ai.providers import AIProviderError
from app.config import get_settings
from app.api.planning import orchestrator
from app.dependencies import CurrentUser, DBSession
from app.schemas import AssignmentInput, SimulationRequest, SimulationResponse
from app.services.constraints import ConstraintService, canonical_diff, impact_for_diff, valid_outage_quantity
from app.services.events import owned_event
from app.services.plan_description import human_diff, plan_title
from app.services.planning_rules import anchor_rules, merge_rules, rule_ids, rule_room_ids
from app.services.schedule_solver import solve_schedule

router = APIRouter(prefix="/events/{event_id}", tags=["simulation"])
constraints = ConstraintService()


def _has_scenario_input(hypothesis: ScenarioHypothesis) -> bool:
    return bool(hypothesis.changes or hypothesis.unavailability or rule_ids(hypothesis.planning_rules)
                or hypothesis.planning_rules.minimum_room_gap_minutes)


def _simulation(event, hypothesis: ScenarioHypothesis) -> SimulationResponse:
    base = constraints.snapshot(event)
    active_rooms = {row.id for row in base.resources.values() if row.kind.value == "ROOM"}
    if rule_ids(hypothesis.planning_rules) - base.activities.keys() or rule_room_ids(hypothesis.planning_rules) - active_rooms:
        raise HTTPException(422, detail="Select existing activities and rooms for the hypothetical rules.")
    hypothetical, preflight = constraints.apply_changes(base, hypothesis.changes)
    hypothetical = replace(hypothetical, planning_rules=merge_rules(base.planning_rules, anchor_rules(event, hypothesis.planning_rules)))
    diff = canonical_diff(event, hypothesis.changes)
    affected = {row["activity_id"] for row in diff}
    for closure in hypothesis.unavailability:
        resource = hypothetical.resources.get(closure.resource_id)
        if resource is None:
            raise HTTPException(422, detail="Select an active resource from this event.")
        if not valid_outage_quantity(resource, closure):
            raise HTTPException(422, detail=f"Review the unavailable quantity for {resource.name}.")
    hypothetical = replace(hypothetical, closures=(*base.closures, *hypothesis.unavailability))
    if any(item.code in {"UNKNOWN_ACTIVITY", "DUPLICATE_CHANGE"} for item in preflight):
        raise HTTPException(422, detail="Select distinct existing activities for the simulation.")
    result = constraints.validate_snapshot(hypothetical, preflight)
    affected.update(key for item in result.violations for key in item.activity_ids)
    return SimulationResponse(
        event_id=event.id,
        base_version=event.version,
        validation=result,
        affected_activity_ids=sorted(affected),
        hypothetical_diff=diff,
    )


@router.post("/simulate/interpret")
async def interpret_scenario(
    event_id: str, payload: NarrativeInput, db: DBSession, user: CurrentUser, request: Request
):
    event = owned_event(db, event_id, user.id)
    hypothesis = await orchestrator(request, "scenario_simulator", event).interpret_scenario(
        event, payload.text
    )
    if (
        not _has_scenario_input(hypothesis)
        and not hypothesis.clarification_questions
    ):
        hypothesis.clarification_questions = ["Which activity or resource changes, and when?"]
    try:
        _simulation(event, hypothesis)
    except HTTPException:
        hypothesis.clarification_questions.append(
            "Select existing event activities and resources in the hypothetical scenario."
        )
    resources = set(constraints.snapshot(event).resources)
    if any(
        (change.room_id and change.room_id not in resources)
        or set(change.assignment_resource_ids or ()) - resources
        or any(row.resource_id not in resources for row in change.assignments or ())
        for change in hypothesis.changes
    ):
        hypothesis.clarification_questions.append(
            "Which existing room or assignments should the affected activity use?"
        )
    return {
        "base_version": event.version,
        "hypothesis": hypothesis.model_dump(mode="json", exclude_none=True),
    }


@router.post("/simulate")
async def simulate(
    event_id: str,
    payload: ScenarioRun | SimulationRequest,
    db: DBSession,
    user: CurrentUser,
    request: Request,
):
    event = owned_event(db, event_id, user.id)
    if isinstance(payload, SimulationRequest):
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
        raise HTTPException(
            409,
            detail={
                "code": "STALE_SCENARIO",
                "message": "The event changed. Reinterpret the scenario.",
            },
        )
    if payload.hypothesis.clarification_questions or not _has_scenario_input(payload.hypothesis):
        raise HTTPException(422, detail="Clarify the scenario before running it.")
    result = _simulation(event, payload.hypothesis)
    constraints_input = []
    assignment_overrides = {}
    baseline = constraints.snapshot(event)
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
    alternatives = []
    search_status = "FEASIBLE" if result.validation.feasible else "NOT_RUN"
    search_reason = None
    if not result.validation.feasible:
        settings = get_settings()
        intent = PlanningIntent.model_validate(merge_rules(payload.hypothesis.planning_rules,
            PlanningIntent(constraints=constraints_input)).model_dump())
        search = await asyncio.to_thread(
            solve_schedule,
            event,
            intent,
            LogisticsStrategies(),
            closures=tuple(payload.hypothesis.unavailability),
            assignment_overrides=assignment_overrides,
            limit=3,
            time_limit=settings.solver_max_seconds,
            seed=settings.solver_seed,
            impact_weights=settings.ai_impact_weights,
        )
        search_status = search.status
        search_reason = search.reason
        for solution in search.solutions:
            if diff := canonical_diff(event, solution):
                if diff not in alternatives:
                    alternatives.append(diff)
        alternatives.sort(key=lambda diff: impact_for_diff(diff, event, settings.ai_impact_weights)["disruption_score"])
    pipeline = orchestrator(request, "scenario_simulator", event)
    explanation = None
    narration_error = None
    try:
        explanation = await pipeline.impact_agent.run(
            human_diff(event, result.hypothetical_diff),
            {
                **impact_for_diff(result.hypothetical_diff, event),
                "event time zone": event.timezone,
                "affected activities": [
                    row.title for row in event.activities if row.id in result.affected_activity_ids
                ],
                "violations": [item.message for item in result.validation.violations],
                "alternatives": [human_diff(event, diff) for diff in alternatives],
            },
        )
    except AIProviderError as exc:
        narration_error = exc.code
    return {
        **result.model_dump(mode="json"),
        "alternatives": alternatives,
        "alternative_titles": [plan_title(event, diff) for diff in alternatives],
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
    }
