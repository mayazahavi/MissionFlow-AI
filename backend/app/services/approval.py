from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session, selectinload

from app.ai.contracts import INCIDENT_ANALYSIS_VERSION, IncidentFacts, PlanningIntent, SchedulePreference
from app.ai.incident_facts import speaker_delay_start
from app.config import get_settings
from app.models import (
    Activity,
    Assignment,
    AuditEvent,
    Event,
    EventStatus,
    Incident,
    IncidentStatus,
    Proposal,
    ProposalStatus,
    User,
)
from app.schemas import ActivityChange, ApprovalResponse, CrossActivityRules
from app.services.constraints import ConstraintService, as_utc, canonical_diff, unnecessary_assignments
from app.services.events import TERMINAL, validate_readiness
from app.services.planning_rules import anchor_rules, merge_rules
from app.services.schedule_solver import follows_planning_intent, validate_incident_restrictions


class ApprovalError(RuntimeError):
    code = "APPROVAL_ERROR"
    status_code = 422


class StaleProposalError(ApprovalError):
    code = "STALE_PROPOSAL"
    status_code = 409


class MissingProposalError(ApprovalError):
    code = "PROPOSAL_NOT_FOUND"
    status_code = 404


class InvalidProposalError(ApprovalError):
    code = "INVALID_PROPOSAL"
    status_code = 422


class ApprovalService:
    def __init__(self, constraints: ConstraintService) -> None:
        self.constraints = constraints

    def approve(
        self,
        db: Session,
        *,
        proposal_id: str,
        base_version: int,
        actor: User,
        request_id: str | None,
        kind: str = "recovery",
    ) -> ApprovalResponse:
        try:
            proposal = db.get(Proposal, proposal_id)
            if proposal is None or proposal.kind != kind:
                raise MissingProposalError("Proposal not found")
            event = db.scalar(
                select(Event)
                .where(Event.id == proposal.event_id, Event.created_by_id == actor.id)
                .execution_options(populate_existing=True)
                .with_for_update()
                .options(
                    selectinload(Event.resources),
                    selectinload(Event.activities).selectinload(Activity.assignments),
                    selectinload(Event.activities).selectinload(Activity.predecessors),
                )
            )
            if event is None:
                raise MissingProposalError("Proposal not found")
            db.refresh(proposal)
            if base_version != proposal.base_version or event.version != proposal.base_version:
                raise StaleProposalError(
                    "Proposal was built on version "
                    f"{proposal.base_version}; current version is {event.version}."
                )
            if datetime.now(UTC) >= as_utc(proposal.created_at) + timedelta(
                hours=get_settings().proposal_expiry_hours
            ):
                raise StaleProposalError("The proposal expired. Generate a new preview.")
            if proposal.status != ProposalStatus.VALIDATED:
                raise InvalidProposalError("Only a validated proposal can be approved")
            if event.status in TERMINAL:
                raise StaleProposalError("This event is read-only.")
            incident = db.get(Incident, proposal.incident_id) if proposal.incident_id else None
            changes = [ActivityChange.model_validate(raw) for raw in proposal.changes]
            before = self.constraints.snapshot(event)
            after, errors = self.constraints.apply_changes(before, changes)
            if errors or unnecessary_assignments(before, after):
                raise InvalidProposalError("Proposal contains invalid changes or unnecessary resource assignments.")
            facts = None
            if kind == "recovery":
                if (
                    incident is None
                    or incident.event_id != event.id
                    or (
                        incident.status != IncidentStatus.OPTIONS_READY
                        or incident.interpretation_version != event.version
                        or not incident.confirmed_facts
                        or (incident.interpretation or {}).get("_analysis_version") != INCIDENT_ANALYSIS_VERSION
                    )
                ):
                    raise StaleProposalError("Review and regenerate this recovery proposal first.")
                facts = IncidentFacts.model_validate(incident.confirmed_facts)
                if not validate_incident_restrictions(event, facts, changes, self.constraints):
                    raise InvalidProposalError(
                        "The proposal violates confirmed incident restrictions."
                    )
            validation = validate_readiness(event, self.constraints, changes)
            if not validation.feasible:
                raise InvalidProposalError(validation.violations[0].message)
            intent = PlanningIntent.model_validate(
                proposal.agent_metadata.get("planning_intent", {})
            )
            if not follows_planning_intent(event, changes, intent):
                raise InvalidProposalError("The proposal violates the reviewed planning intent.")
            diff = canonical_diff(event, proposal.changes)
            existing_rules = CrossActivityRules.model_validate(event.planning_rules or {})
            reviewed_rules = facts.planning_rules if facts else intent
            if facts and facts.preserve_activity_ids:
                reviewed_rules = merge_rules(reviewed_rules, CrossActivityRules(constraints=[
                    SchedulePreference(activity_id=key, preserve=True) for key in facts.preserve_activity_ids
                ]))
            reviewed_rules = anchor_rules(event, reviewed_rules)
            if facts and facts.type == "SPEAKER_DELAY":
                affected = next(row for row in event.activities if row.id == facts.activity_id)
                reviewed_rules = merge_rules(reviewed_rules, CrossActivityRules(constraints=[
                    SchedulePreference(
                        activity_id=affected.id,
                        earliest_start=speaker_delay_start(affected.starts_at, facts),
                    )
                ]))
            new_rules = merge_rules(existing_rules, reviewed_rules)
            if existing_rules != new_rules:
                event.planning_rules = new_rules.model_dump(mode="json")
                diff.append({
                    "before": {"planning_rules": existing_rules.model_dump(mode="json")},
                    "after": {"planning_rules": event.planning_rules},
                })
            if facts and facts.unavailability:
                outage = facts.unavailability.model_dump(mode="json")
                resource = next(
                    row for row in event.resources if row.id == facts.unavailability.resource_id
                )
                if resource.kind.value == "EQUIPMENT":
                    outage["total_quantity"] = resource.quantity
                diff.append({"after": {"name": resource.name, "outage": outage}})
            if not diff:
                raise InvalidProposalError("Proposal contains no effective change")
            by_id = {activity.id: activity for activity in event.activities}
            for change in changes:
                activity = by_id[change.activity_id]
                if change.starts_at is not None:
                    activity.starts_at = change.starts_at
                if change.ends_at is not None:
                    activity.ends_at = change.ends_at
                if "room_id" in change.model_fields_set:
                    activity.room_id = change.room_id
                if change.assignments is not None or change.assignment_resource_ids is not None:
                    previous = {row.resource_id: row for row in activity.assignments}
                    if change.assignments is not None:
                        new_assignments = [
                            (row.resource_id, row.units, row.role, row.required_capability)
                            for row in change.assignments
                        ]
                    else:
                        new_assignments = [
                            (
                                resource_id,
                                previous[resource_id].units,
                                previous[resource_id].role,
                                previous[resource_id].required_capability,
                            )
                            if resource_id in previous
                            else (resource_id, 1, "", "")
                            for resource_id in change.assignment_resource_ids
                        ]
                    retained = {resource_id for resource_id, _, _, _ in new_assignments}
                    activity.assignments[:] = [
                        row for row in activity.assignments if row.resource_id in retained
                    ]
                    for resource_id, units, role, required_capability in new_assignments:
                        if resource_id in previous:
                            previous[resource_id].units = units
                            previous[resource_id].role = role
                            previous[resource_id].required_capability = required_capability
                        else:
                            activity.assignments.append(
                                Assignment(
                                    resource_id=resource_id,
                                    units=units,
                                    role=role,
                                    required_capability=required_capability,
                                )
                            )
            old_version = event.version
            event.version += 1
            event.updated_at = datetime.now(UTC)
            if event.status in {EventStatus.DRAFT, EventStatus.READY}:
                event.validated_version = event.version
            with db.no_autoflush:
                accepted = db.execute(
                    update(Proposal)
                    .where(Proposal.id == proposal.id, Proposal.status == ProposalStatus.VALIDATED)
                    .values(status=ProposalStatus.APPROVED, approved_at=datetime.now(UTC))
                )
            if accepted.rowcount != 1:
                raise StaleProposalError("The proposal was already reviewed.")
            if incident is not None:
                incident.status = IncidentStatus.RESOLVED
            decision = {
                "title": proposal.title, "explanation": proposal.explanation,
                "impact": {key: value for key, value in proposal.impact.items() if key != "diff"},
            }
            audit = AuditEvent(
                event_id=event.id,
                incident_id=proposal.incident_id,
                proposal_id=proposal.id,
                actor_id=actor.id,
                action="PROPOSAL_APPROVED",
                origin="manager_approval",
                old_version=old_version,
                new_version=event.version,
                diff=[*diff, {"decision": decision}],
                request_id=request_id,
            )
            db.add(audit)
            db.flush()
            db.commit()
            return ApprovalResponse(
                event_id=event.id,
                previous_version=old_version,
                new_version=event.version,
                audit_id=audit.id,
                proposal_id=proposal.id,
            )
        except Exception:
            db.rollback()
            raise
