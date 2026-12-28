from __future__ import annotations

import asyncio
import json
import re
from time import monotonic
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.ai.agents import (
    EventSetupAgent,
    ImpactNarrator,
    IncidentAnalysisAgent,
    LogisticsAgent,
    PlanningAgent,
    ScenarioAgent,
)
from app.ai.contracts import (
    DraftContent,
    INCIDENT_ANALYSIS_VERSION,
    IncidentExtraction,
    IncidentFacts,
    LogisticsStrategies,
    PlanningIntent,
    ReportedUnavailability,
    RoomPreference,
    ScenarioExtraction,
    ScenarioHypothesis,
    SchedulePreference,
)
from app.ai.draft_merge import ground_draft_timezone, merge_draft
from app.ai.planning_input import ground_planning_intent, preference_context
from app.ai.incident_facts import ground_incident, ground_scenario, speaker_delay_start
from app.ai.language import ResponsePreference, prose, response_preference, select_response_language
from app.ai.providers import AIProvider, AIProviderError, trace_id, workflow_deadline
from app.ai.workspace_assistant import WorkspaceAssistant
from app.config import Settings
from app.models import (
    ActivityStatus,
    Event,
    Incident,
    IncidentStatus,
    Proposal,
    ProposalStatus,
    ResourceKind,
)
from app.schemas import AnalyzeResponse, CrossActivityRules, IncidentRead, ProposalRead
from app.services.constraints import ConstraintService, as_utc, canonical_diff, impact_for_diff, valid_outage_quantity
from app.services.events import validate_readiness
from app.services.plan_description import alternative_tradeoffs, describe_rules, human_diff, plan_title
from app.services.planning_rules import anchor_rules, merge_rules, rule_ids, rule_room_ids
from app.services.resource_requirements import missing_capabilities
from app.services.schedule_solver import schedule_search_limit_reason, solve_schedule


def event_context(event: Event, *, logistics: bool = False) -> dict:
    activities = [
        {
            "id": row.id,
            "code": row.code,
            "title": row.title,
            "starts_at": as_utc(row.starts_at).isoformat() if row.starts_at else None,
            "ends_at": as_utc(row.ends_at).isoformat() if row.ends_at else None,
            "duration_minutes": row.duration_minutes
            or (
                (as_utc(row.ends_at) - as_utc(row.starts_at)).total_seconds() / 60
                if row.starts_at and row.ends_at
                else None
            ),
            "room_id": row.room_id,
            "locked": row.locked,
            "expected_attendance": row.expected_attendance,
            "required_capabilities": row.required_capabilities,
            "resource_requirements": row.resource_requirements or [],
            "setup_minutes": row.setup_minutes,
            "teardown_minutes": row.teardown_minutes,
            "assignments": [
                {
                    "resource_id": item.resource_id,
                    "units": item.units,
                    "role": item.role,
                    "required_capability": item.required_capability,
                }
                for item in row.assignments
            ],
        }
        for row in event.activities
        if row.status != ActivityStatus.CANCELLED
    ]
    resources = [
        {
            "id": row.id,
            "name": row.name,
            "code": row.code,
            "kind": row.kind.value,
            "capacity": row.capacity,
            "quantity": row.quantity,
            "capabilities": row.capabilities,
            "roles": (row.metadata_json or {}).get("roles", []) if row.kind == ResourceKind.STAFF else [],
            "availability": row.availability,
            "outages": row.outages,
        }
        for row in event.resources
        if row.is_active
    ]
    if logistics:
        for activity in activities:
            activity["eligible_room_ids"] = [
                resource["id"]
                for resource in resources
                if resource["kind"] == ResourceKind.ROOM
                and (resource["capacity"] or 0) >= activity["expected_attendance"]
                and not missing_capabilities(activity["required_capabilities"], resource["capabilities"])
            ]
    return {
        "event": {
            "version": event.version,
            "timezone": event.timezone,
            "starts_at": as_utc(event.starts_at).isoformat(),
            "ends_at": as_utc(event.ends_at).isoformat(),
        },
        "activities": activities,
        "resources": resources,
        "planning_rules": event.planning_rules or {},
        "dependencies": [
            {
                "predecessor_id": edge.predecessor_id,
                "successor_id": edge.successor_id,
                "minimum_gap_minutes": edge.minimum_gap_minutes,
            }
            for row in event.activities
            for edge in row.predecessors
        ],
    }


_GAP_MINUTES = re.compile(
    r"(?:(?:\bgap\b|\bbreak\b|\binterval\b|\bturnaround\b|מרווח|הפסקה|פער)"
    r"[^\d.!?\n]{0,36}(\d{1,4})\s*(?:min(?:ute)?s?\b|דקות|דקה))"
    r"|(?:(\d{1,4})\s*(?:min(?:ute)?s?\b|דקות|דקה)\s+(?:between\b|בין))",
    re.IGNORECASE,
)
_REQUIRED_GAP = re.compile(
    r"(?:\b(?:minimum|mandatory|required|at least|must)\b[^.!?\n]{0,80}\b(?:gap|break|interval)\b"
    r"|\b(?:gap|break|interval)\b[^.!?\n]{0,50}\b(?:minimum|mandatory|required|at least|must)\b"
    r"|(?:פער|מרווח|הפסקה)[^.!?\n]{0,50}(?:לפחות|חובה|מינימלי))", re.IGNORECASE,
)


def clarification_history(incident: Incident) -> list[str]:
    return (incident.interpretation or {}).get("_clarifications", [])


def incident_response_preference(incident: Incident) -> ResponsePreference:
    stored = (incident.interpretation or {}).get("_response_preference")
    if stored is not None:
        return ResponsePreference.model_validate(stored)
    policy = select_response_language(incident.raw_text)
    for answer in clarification_history(incident):
        policy = select_response_language(answer, policy)
    return policy


def report_for_gap_review(incident: Incident) -> str:
    original = incident.raw_text
    corrections = [text for text in clarification_history(incident)
                   if _GAP_MINUTES.search(text) or _REQUIRED_GAP.search(text)]
    return "\n".join([original, *corrections])


def _gap_requires_review(event: Event, facts: IncidentFacts, report: str) -> bool:
    requirements = {}
    for clause in re.split(r"[.!?;\n]", report):
        minutes = {int(first or second) for first, second in _GAP_MINUTES.findall(clause)}
        if not minutes and not _REQUIRED_GAP.search(clause):
            continue
        named = frozenset(row.id for row in event.activities if row.title.casefold() in clause.casefold())
        # A correction naming the same pair replaces the earlier request for that pair.
        requirements[named if len(named) == 2 else frozenset()] = minutes or {1}
    for pair, minutes in requirements.items():
        gaps = [row.minimum_gap_minutes for row in facts.planning_rules.dependencies
                if not pair or frozenset((row.predecessor_id, row.successor_id)) == pair]
        if not pair:
            gaps.append(facts.planning_rules.minimum_room_gap_minutes)
        if max(gaps, default=0) < max(minutes):
            return True
    return False


def facts_problems(event: Event, facts: IncidentFacts, report: str = "") -> list[str]:
    activity_ids = {item.id for item in event.activities if item.status != ActivityStatus.CANCELLED}
    problems = [
        question for question in facts.clarification_questions
        if facts.type != "SPEAKER_DELAY" or not re.search(
            r"^(?:(?:which|what) (?:speaker(?:\s*\?| is (?:running late|delayed))"
            r"|activity is (?:affected|delayed))|how many minutes (?:late|of delay)"
            r"|איזו פעילות מושפעת|בכמה דקות (?:יאחר|המרצה יאחר))", question.strip(), re.I
        )
    ]
    rooms = {row.id for row in event.resources if row.is_active and row.kind == ResourceKind.ROOM}
    if rule_ids(facts.planning_rules) - activity_ids or rule_room_ids(facts.planning_rules) - rooms:
        problems.append("Identify the existing activities and rooms for the scheduling requirements.")
    if any(row.predecessor_id == row.successor_id for row in facts.planning_rules.dependencies):
        problems.append("A required gap must refer to two different activities.")
    if facts.unsupported_requirements:
        problems.extend(f"This requirement needs clarification before planning: {value}" for value in facts.unsupported_requirements)
    if _gap_requires_review(event, facts, report):
        problems.append("Review the required time gap. Specify which activity must end first, which follows, and the minimum gap in minutes.")
    if facts.activity_id and facts.activity_id not in activity_ids:
        problems.append(prose("Which activity in this event is affected?", "איזו פעילות באירוע מושפעת?"))
    if set(facts.preserve_activity_ids) - activity_ids:
        problems.append(prose("Which existing activities should stay fixed?", "אילו פעילויות צריכות להישאר בשיבוץ הקיים?"))
    if facts.type == "SPEAKER_DELAY":
        if not facts.activity_id:
            problems.append(prose("Which activity is affected by the speaker delay?", "איזו פעילות מושפעת מהאיחור של המרצה?"))
            if not facts.delay_minutes:
                problems.append(prose(
                    "How many minutes late will the speaker arrive?", "בכמה דקות יאחר המרצה?",
                ))
        elif facts.activity_id in activity_ids:
            affected = next(row for row in event.activities if row.id == facts.activity_id)
            if affected.starts_at is None:
                problems.append(
                    "Assign the activity an original start time before resolving the delay."
                )
            elif speaker_delay_start(affected.starts_at, facts) is None:
                problems.append(prose(
                    "How many minutes late will the speaker arrive?", "בכמה דקות יאחר המרצה?",
                ))
    if facts.type.endswith("_UNAVAILABLE"):
        kind = facts.type.split("_")[0]
        valid = {item.id: item for item in event.resources if item.is_active and item.kind.value == kind}
        if (not facts.unavailability and not facts.clarification_questions) or (
            facts.unavailability and facts.unavailability.resource_id not in valid
        ):
            problems.append(prose("Which resource is unavailable, and during what time window?", "איזה משאב אינו זמין ובאילו שעות?"))
        elif facts.unavailability and (
            facts.unavailability.ends_at <= as_utc(event.starts_at)
            or facts.unavailability.starts_at >= as_utc(event.ends_at)
        ):
            problems.append(prose("Which part of the event operating window is affected?",
                                  "באילו שעות במהלך האירוע המשאב אינו זמין?"))
        if facts.unavailability and (resource := valid.get(facts.unavailability.resource_id)):
            if not valid_outage_quantity(resource, facts.unavailability):
                problems.append(prose(f"Review the unavailable quantity and unit numbers for {resource.name}.",
                                      f"נא לבדוק את הכמות ומספרי היחידות של {resource.name} שאינן זמינות."))
            elif kind == "EQUIPMENT" and resource.quantity > 1 and facts.unavailability.unavailable_quantity is None:
                problems.append(prose(f"How many units of {resource.name} are unavailable? The inventory contains {resource.quantity} units.",
                                      f"כמה יחידות של {resource.name} אינן זמינות? המלאי כולל {resource.quantity} יחידות."))
    if facts.type == "UNKNOWN":
        problems.append(prose("Describe a delay or a room, staff or equipment outage.", "תארו את האיחור או את חוסר הזמינות של חדר, איש צוות או ציוד."))
    return list(dict.fromkeys(problems))


class AIOrchestrator:
    def __init__(self, provider: AIProvider, constraints: ConstraintService, settings: Settings):
        self.provider = provider
        self.constraints = constraints
        self.settings = settings
        self.event_setup = EventSetupAgent(provider)
        self.incident_agent = IncidentAnalysisAgent(provider)
        self.planning_agent = PlanningAgent(provider)
        self.logistics_agent = LogisticsAgent(provider)
        self.scenario_agent = ScenarioAgent(provider)
        self.impact_agent = ImpactNarrator(provider)
        self.workspace_assistant = WorkspaceAssistant(provider)

    def start(self, correlation: str | None = None) -> None:
        trace_id.set(correlation or uuid4().hex)
        workflow_deadline.set(monotonic() + self.settings.ai_workflow_seconds)

    async def create_draft(
        self, text: str, draft: DraftContent | None = None, saved: DraftContent | None = None
    ) -> DraftContent:
        previous = saved if saved is not None else draft
        language = select_response_language(text, previous.response_preference if previous is not None else None)
        response_preference.set(language)
        extracted = await self.event_setup.run(text, draft)
        extracted.response_preference = language
        ground_draft_timezone(extracted, draft, text)
        extracted = merge_draft(extracted, draft, saved, text)
        if extracted.starts_at and extracted.ends_at and extracted.ends_at <= extracted.starts_at:
            extracted.ends_at = None
            extracted.missing_fields.append("Event end")
            question = prose("When does the event end after it starts?", "מתי האירוע מסתיים? שעת הסיום חייבת להיות אחרי שעת ההתחלה.")
            extracted.clarification_questions = [question, *extracted.clarification_questions][:10]
        return DraftContent.model_validate(extracted.model_dump())

    def incident_response(self, incident: Incident, proposals=()) -> AnalyzeResponse:
        return AnalyzeResponse(
            incident=IncidentRead.model_validate(incident),
            proposals=[ProposalRead.model_validate(p) for p in proposals],
            provider_mode=self.provider.mode,
            simulated=self.provider.simulated,
        )

    async def analyze(
        self, db: Session, event: Event, incident: Incident, clarification: str = ""
    ) -> AnalyzeResponse:
        if incident.status in {IncidentStatus.RESOLVED, IncidentStatus.CANCELLED}:
            raise HTTPException(409, detail="This incident is closed.")
        base_version = event.version
        _claim(db, incident, IncidentStatus.INTERPRETING)
        context = event_context(event)
        context["activity_hint"] = incident.activity_id
        history = clarification_history(incident)
        language = select_response_language(clarification, incident_response_preference(incident))
        response_preference.set(language)
        if clarification and (not history or history[-1] != clarification):
            history = [*history, clarification][-6:]
            incident.interpretation = {**(incident.interpretation or {}), "_clarifications": history,
                                       "_response_preference": language.model_dump()}
            db.commit()
        if history and incident.interpretation_version == event.version:
            context["previous_unconfirmed_interpretation"] = incident.confirmed_facts or self.incident_response(incident).incident.interpretation
        try:
            answers = "\n".join(f"Answer {number}: {text}" for number, text in enumerate(history, 1))
            extracted = await self.incident_agent.run(incident.raw_text, context, answers)
            previous = context.get("previous_unconfirmed_interpretation") or {}
            if isinstance(extracted, IncidentExtraction) and previous.get("type") == extracted.type:
                for field in ("activity_id", "delay_minutes"):
                    if getattr(extracted, field) is None and previous.get(field) is not None:
                        setattr(extracted, field, previous[field])
                for field in ("preserve_activity_ids", "planning_rules", "unsupported_requirements"):
                    if field not in extracted.model_fields_set and field in previous:
                        extracted = IncidentExtraction.model_validate({**extracted.model_dump(), field: previous[field]})
            partial = previous.get("reported_unavailability") if previous.get("type") == extracted.type else None
            facts = (
                ground_incident(event, extracted, context, ReportedUnavailability.model_validate(partial) if partial else None,
                                report="\n".join([incident.raw_text, *history]))
                if isinstance(extracted, IncidentExtraction)
                else extracted
            )
            facts.clarification_questions = facts_problems(event, facts, report_for_gap_review(incident))
        except AIProviderError as exc:
            self.fail_incident(db, incident, exc)
            raise
        current_version = db.scalar(
            select(Event.version).where(Event.id == event.id).with_for_update()
        )
        if current_version != base_version:
            error = AIProviderError(
                "STALE_INTERPRETATION", "The event changed. Interpret and review the current version."
            )
            self.fail_incident(db, incident, error)
            raise HTTPException(409, detail={"code": error.code, "message": str(error)})
        incident.interpretation = {**facts.model_dump(mode="json"), "_clarifications": history,
                                   "_response_preference": language.model_dump(),
                                   "_analysis_version": INCIDENT_ANALYSIS_VERSION}
        incident.interpretation_version = base_version
        incident.confirmed_facts = None
        incident.error_code = None
        incident.error_message = None
        incident.type = facts.type
        incident.activity_id = (
            facts.activity_id
            if any(row.id == facts.activity_id for row in event.activities)
            else None
        )
        incident.status = (
            IncidentStatus.NEEDS_CLARIFICATION
            if facts.clarification_questions
            else IncidentStatus.REVIEW_REQUIRED
        )
        db.commit()
        return self.incident_response(incident)

    @staticmethod
    def fail_incident(db: Session, incident: Incident, exc: AIProviderError) -> None:
        incident_id, revision = incident.id, incident.revision
        db.rollback()
        db.execute(
            update(Incident)
            .where(
                Incident.id == incident_id,
                Incident.revision == revision,
                Incident.status.in_([IncidentStatus.INTERPRETING, IncidentStatus.GENERATING]),
            )
            .values(
                status=IncidentStatus.FAILED,
                error_code=exc.code,
                error_message=str(exc),
                revision=revision + 1,
            )
        )
        db.commit()

    async def plan(
        self, db: Session, event: Event, text: str, incident: Incident | None = None,
        prior_language: ResponsePreference | None = None,
    ) -> dict:
        base_version = event.version
        result = await self._prepare_plan(db, event, text, incident, prior_language)
        # Clarification, no-change and limited-search responses must also describe
        # the current event, even though they have no proposal to persist.
        self._require_current_preview(db, event.id, base_version)
        return result

    @staticmethod
    def _require_current_preview(db: Session, event_id: str, base_version: int) -> None:
        version = db.scalar(select(Event.version).where(Event.id == event_id).with_for_update())
        if version != base_version:
            raise HTTPException(
                409,
                detail={
                    "code": "STALE_EVENT_VERSION",
                    "message": "The event changed while the preview was being prepared.",
                    "current_version": version,
                },
            )

    async def _prepare_plan(
        self, db: Session, event: Event, text: str, incident: Incident | None,
        prior_language: ResponsePreference | None,
    ) -> dict:
        language = incident_response_preference(incident) if incident else select_response_language(text, prior_language)
        response_preference.set(language)
        facts = IncidentFacts.model_validate(incident.confirmed_facts) if incident else None
        base_version = event.version
        if reason := schedule_search_limit_reason(event):
            return {
                "status": "SEARCH_LIMIT",
                "base_version": base_version,
                "response_preference": language,
                "proposals": [],
                "reason": reason,
            }
        context = event_context(event)
        advisory_errors = {}
        try:
            intent = await self.planning_agent.run(text, context if facts else preference_context(context), facts)
        except AIProviderError as error:
            if facts is None:
                raise
            advisory_errors["Recovery preferences"] = error.code
            intent = PlanningIntent()
        if facts is None:
            intent = ground_planning_intent(event, intent, text)
        activities = {row["id"] for row in context["activities"]}
        rooms = {item["id"] for item in context["resources"] if item["kind"] == "ROOM"}
        recovery_rooms = []
        if facts is not None:
            # Confirmed incident facts and stored event rules define the hard
            # recovery constraints. Generated strategies only guide the search.
            recovery_preferences = [
                row for row in intent.constraints if row.activity_id in activities
            ]
            recovery_rooms = [
                RoomPreference(activity_id=row.activity_id, room_id=row.room_id)
                for row in recovery_preferences
                if row.room_id is not None and row.room_id in rooms
            ]
            intent = PlanningIntent(
                constraints=[
                    SchedulePreference(
                        activity_id=row.activity_id, preferred_start=row.preferred_start
                    )
                    for row in recovery_preferences
                    if row.preferred_start is not None
                ],
            )
        references_ok = all(
            row.activity_id in activities
            and (row.room_id is None or row.room_id in rooms)
            and (row.preferred_room_id is None or row.preferred_room_id in rooms)
            for row in intent.constraints
        ) and rule_ids(intent).issubset(activities)
        if intent.clarification_questions or intent.unsupported_requirements or not references_ok:
            return {
                "status": "NEEDS_CLARIFICATION",
                "base_version": base_version,
                "response_preference": language,
                "proposals": [],
                "questions": [
                    *intent.clarification_questions,
                    *[
                        f"This requirement needs revision before planning: {value}"
                        for value in intent.unsupported_requirements
                    ],
                ]
                or [prose("Which existing activities or rooms did you mean?", "לאילו פעילויות או חדרים קיימים התכוונתם?")],
            }
        logistics_context = event_context(event, logistics=True)
        try:
            logistics = await self.logistics_agent.run(logistics_context, intent, facts)
        except AIProviderError as error:
            advisory_errors["Logistics suggestions"] = error.code
            logistics = LogisticsStrategies()
        eligible = {
            row["id"]: set(row["eligible_room_ids"]) for row in logistics_context["activities"]
        }
        logistics.preferred_rooms = [
            row
            for row in [
                *logistics.preferred_rooms,
                *recovery_rooms,
                *[
                    RoomPreference(activity_id=rule.activity_id, room_id=rule.preferred_room_id)
                    for rule in intent.constraints
                    if rule.preferred_room_id
                ],
            ]
            if row.room_id in eligible.get(row.activity_id, ())
        ]
        limit = min(self.settings.ai_max_proposals, 3) if incident else 1
        stored_rules = merge_rules(CrossActivityRules(), CrossActivityRules.model_validate(event.planning_rules or {}))
        effective_rules = merge_rules(stored_rules, facts.planning_rules if facts else intent)
        rules_changed = not incident and stored_rules != effective_rules
        search = await asyncio.to_thread(
            solve_schedule,
            event,
            intent,
            logistics,
            facts=facts,
            limit=limit,
            time_limit=self.settings.solver_max_seconds,
            seed=self.settings.solver_seed,
            impact_weights=self.settings.ai_impact_weights,
            prioritize_preferences=incident is None,
        )
        if not search.solutions:
            return {
                "status": search.status,
                "base_version": base_version,
                "response_preference": language,
                "proposals": [],
                "reason": search.reason,
            }
        if rules_changed:
            effective_rules = merge_rules(stored_rules, anchor_rules(event, intent))
        ranked = []
        seen = set()
        for changes in search.solutions:
            diff = canonical_diff(event, changes)
            if not diff and not rules_changed and not (facts and facts.unavailability):
                continue
            key = json.dumps(diff, sort_keys=True)
            if key in seen:
                continue
            seen.add(key)
            impact = impact_for_diff(diff, event, self.settings.ai_impact_weights)
            ranked.append((impact["disruption_score"], key, changes, diff, impact))
        if not ranked:
            return {
                "status": "NO_CHANGES",
                "base_version": base_version,
                "response_preference": language,
                "proposals": [],
                "reason": "The existing plan already satisfies these constraints.",
            }
        proposals = []
        validation_results = []
        ranked.sort(key=lambda row: (row[0], row[4]["absolute_shift_minutes"], row[4]["room_moves"],
                                    row[4]["total_delay_minutes"], row[1]))
        for index, (_, _, changes, diff, impact) in enumerate(ranked, 1):
            validation = validate_readiness(event, self.constraints, changes)
            if not validation.feasible:
                continue
            validation_results.append((index, changes, diff, impact, validation))

        if validation_results:
            recommended = validation_results[0][3]
        for index, changes, diff, impact, validation in validation_results:
            narrative = None
            narration_error = None
            try:
                narrative = await self.impact_agent.run(
                    human_diff(event, diff),
                    {
                        "event time zone": event.timezone,
                        "verified plan": True,
                        **impact,
                        "protected sessions": [
                            row.title
                            for row in event.activities
                            if facts and row.id in facts.preserve_activity_ids
                        ],
                        "ranking": "Lowest computed disruption"
                        if index == 1
                        else f"Ranked {index} by computed disruption",
                    },
                )
            except AIProviderError as exc:
                narration_error = exc.code
            proposals.append(
                Proposal(
                    incident_id=incident.id if incident else None,
                    event_id=event.id,
                    base_version=base_version,
                    kind="recovery" if incident else "schedule",
                    title=(
                        "Save verified scheduling requirements"
                        if rules_changed and not diff
                        else plan_title(event, diff, facts.activity_id if facts else None)
                    )[:180],
                    summary="1 activity changes." if impact["changed_activities"] == 1 else f"{impact['changed_activities']} activities change.",
                    changes=[
                        change.model_dump(mode="json", exclude_unset=True) for change in changes
                    ],
                    validation=validation.model_dump(mode="json"),
                    impact={**impact, "diff": diff},
                    score=impact["disruption_score"],
                    status=ProposalStatus.VALIDATED,
                    explanation=narrative.summary if narrative else "",
                    agent_metadata={
                        "provider": self.provider.mode,
                        "model": self.provider.model,
                        "simulated": self.provider.simulated,
                        "trace_id": trace_id.get(),
                        "tradeoffs": narrative.tradeoffs if narrative else [],
                        "decision_summary": "Lowest computed disruption score among the verified options."
                        if index == 1 and incident else None,
                        "computed_tradeoffs": alternative_tradeoffs(impact, recommended) if index > 1 else [],
                        "advisory_errors": advisory_errors,
                        "narration_error": narration_error,
                        "response_preference": language.model_dump(),
                        "solver_seed": self.settings.solver_seed,
                        "solver_max_seconds": self.settings.solver_max_seconds,
                        "planning_intent": intent.model_dump(mode="json"),
                        "reviewed_requirements": describe_rules(event, effective_rules),
                        "protected_activities": [
                            row.title
                            for row in event.activities
                            if facts and row.id in facts.preserve_activity_ids
                        ],
                        "outage": facts.unavailability.model_dump(mode="json")
                        if facts and facts.unavailability
                        else None,
                        "impact_weights": self.settings.ai_impact_weights,
                    },
                )
            )
        self._require_current_preview(db, event.id, base_version)
        if not proposals:
            return {
                "status": "SEARCH_LIMIT",
                "base_version": base_version,
                "response_preference": language,
                "proposals": [],
                "reason": "No independently validated schedule.",
            }
        db.add_all(proposals)
        db.flush()
        return {
            "status": "FEASIBLE",
            "base_version": base_version,
            "response_preference": language,
            "proposals": [ProposalRead.model_validate(item) for item in proposals],
        }

    async def interpret_scenario(
        self, event: Event, text: str, answers: list[str] | None = None, prior_language: ResponsePreference | None = None,
    ) -> ScenarioHypothesis:
        language = prior_language or select_response_language(text)
        turns = (answers or [])[-1:] if prior_language is not None else (answers or [])
        for answer in turns:
            language = select_response_language(answer, language)
        response_preference.set(language)
        context = event_context(event)
        extracted = await self.scenario_agent.run(text, context, answers)
        hypothesis = (
            ground_scenario(event, extracted, context, "\n".join([text, *(answers or [])]))
            if isinstance(extracted, ScenarioExtraction)
            else extracted
        )
        return hypothesis.model_copy(update={"response_preference": language})


def _claim(db: Session, incident: Incident, target: IncidentStatus) -> None:
    from datetime import UTC, datetime, timedelta

    previously = incident.status
    now = datetime.now(UTC)
    busy = {IncidentStatus.GENERATING, IncidentStatus.INTERPRETING}
    if previously in busy and as_utc(incident.updated_at) >= now - timedelta(minutes=3):
        raise HTTPException(409, detail="The incident already has a request in progress.")
    result = db.execute(
        update(Incident)
        .where(
            Incident.id == incident.id,
            Incident.revision == incident.revision,
        )
        .values(
            status=target,
            error_code=None,
            error_message=None,
            updated_at=now,
            revision=incident.revision + 1,
        )
    )
    if result.rowcount != 1:
        raise HTTPException(409, detail="The incident changed. Refresh to continue.")
    db.commit()
