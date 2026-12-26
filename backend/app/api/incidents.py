from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Header, HTTPException, Request, status
from sqlalchemy import func, select

from app.ai.contracts import (
    INCIDENT_ANALYSIS_VERSION,
    ConfirmIncident,
    IncidentFacts,
    NarrativeInput,
)
from app.ai.incident_facts import canonical_incident_locks
from app.ai.orchestrator import _claim, facts_problems, report_for_gap_review
from app.ai.providers import AIProviderError
from app.api.planning import orchestrator
from app.config import get_settings
from app.dependencies import AIWorkflowUser, CurrentUser, DBSession, ManagerUser
from app.models import Event, Incident, IncidentStatus, Proposal, ProposalStatus
from app.schemas import AnalyzeResponse, IncidentCreate, IncidentRead, ProposalRead
from app.services.constraints import as_utc
from app.services.events import creation_receipt, owned_event, require_editable

router = APIRouter(tags=["incidents"])


def _owned_incident(
    db: DBSession, incident_id: str, user_id: str, *, include_schedule: bool = True
):
    incident = db.scalar(
        select(Incident)
        .join(Event, Event.id == Incident.event_id)
        .where(
            Incident.id == incident_id,
            Event.created_by_id == user_id,
        )
        .execution_options(populate_existing=True)
    )
    if incident is None:
        raise HTTPException(404, detail="Incident not found")
    return incident, owned_event(db, incident.event_id, user_id, include_schedule=include_schedule)


def _not_closed(incident: Incident) -> None:
    if incident.status in {IncidentStatus.RESOLVED, IncidentStatus.CANCELLED}:
        raise HTTPException(409, detail="This incident is closed.")


def _proposal_window() -> tuple[datetime, timedelta]:
    lifetime = timedelta(hours=get_settings().proposal_expiry_hours)
    return datetime.now(UTC) - lifetime, lifetime


def _analysis_needs_review(incident: Incident) -> bool:
    return bool(incident.interpretation_version is not None
                and (incident.interpretation or {}).get("_analysis_version") != INCIDENT_ANALYSIS_VERSION
                and incident.status not in {IncidentStatus.RESOLVED, IncidentStatus.CANCELLED})


def _current_recovery_plans(event: Event, cutoff: datetime):
    return (
        Proposal.event_id == event.id,
        Proposal.kind == "recovery",
        Proposal.status == ProposalStatus.VALIDATED,
        Proposal.base_version == event.version,
        Proposal.created_at > cutoff,
    )


def _incident_reads(db: DBSession, event: Event, incidents: list[Incident]) -> list[IncidentRead]:
    candidates = [
        row.id for row in incidents
        if row.status == IncidentStatus.OPTIONS_READY
        and row.interpretation_version == event.version
        and row.confirmed_facts
        and not _analysis_needs_review(row)
    ]
    expirations = {}
    if candidates:
        cutoff, lifetime = _proposal_window()
        expirations = {
            incident_id: as_utc(created_at) + lifetime
            for incident_id, created_at in db.execute(
                select(Proposal.incident_id, func.max(Proposal.created_at))
                .where(Proposal.incident_id.in_(candidates), *_current_recovery_plans(event, cutoff))
                .group_by(Proposal.incident_id)
            )
        }
    return [
        IncidentRead.model_validate(row).model_copy(
            update={"recovery_plans_valid_until": expirations.get(row.id),
                    "analysis_needs_review": _analysis_needs_review(row)}
        )
        for row in incidents
    ]


@router.get("/events/{event_id}/incidents", response_model=list[IncidentRead])
def list_incidents(event_id: str, db: DBSession, user: CurrentUser):
    event = owned_event(db, event_id, user.id, include_schedule=False)
    incidents = list(
        db.scalars(
            select(Incident)
            .where(Incident.event_id == event_id)
            .order_by(Incident.created_at.desc())
        )
    )
    return _incident_reads(db, event, incidents)


@router.post(
    "/events/{event_id}/incidents", response_model=IncidentRead, status_code=status.HTTP_201_CREATED
)
def create_incident(
    event_id: str,
    payload: IncidentCreate,
    db: DBSession,
    manager: ManagerUser,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    event = owned_event(db, event_id, manager.id)
    existing, incident_id = creation_receipt(
        db, manager.id, f"incident:{event_id}", idempotency_key, payload.model_dump_json()
    )
    if existing:
        return _owned_incident(db, existing, manager.id)[0]
    require_editable(event)
    if payload.activity_id and not any(
        activity.id == payload.activity_id for activity in event.activities
    ):
        raise HTTPException(422, detail="Activity does not belong to event")
    if len(payload.raw_text.strip()) < 3:
        raise HTTPException(422, detail="Describe the incident.")
    incident = Incident(
        id=incident_id,
        event_id=event.id,
        activity_id=payload.activity_id,
        reported_by_id=manager.id,
        raw_text=payload.raw_text.strip(),
    )
    db.add(incident)
    db.commit()
    return incident


@router.get("/incidents/{incident_id}", response_model=IncidentRead)
def read_incident(incident_id: str, db: DBSession, user: CurrentUser):
    incident, event = _owned_incident(db, incident_id, user.id, include_schedule=False)
    return _incident_reads(db, event, [incident])[0]


@router.post("/incidents/{incident_id}/interpret", response_model=AnalyzeResponse)
@router.post("/incidents/{incident_id}/analyze", response_model=AnalyzeResponse)
@router.post("/incidents/{incident_id}/clarify", response_model=AnalyzeResponse)
async def interpret_incident(
    incident_id: str,
    db: DBSession,
    manager: AIWorkflowUser,
    request: Request,
    payload: NarrativeInput | None = None,
):
    incident, event = _owned_incident(db, incident_id, manager.id)
    require_editable(event)
    _not_closed(incident)
    pipeline = orchestrator(request, "incident_resolver", event, incident.id)
    return await pipeline.analyze(db, event, incident, payload.text if payload else "")


@router.post("/incidents/{incident_id}/confirm", response_model=IncidentRead)
def confirm_incident(
    incident_id: str, payload: ConfirmIncident, db: DBSession, manager: ManagerUser
):
    incident, event = _owned_incident(db, incident_id, manager.id)
    require_editable(event)
    _not_closed(incident)
    if (payload.base_version != event.version or incident.interpretation_version != event.version
            or _analysis_needs_review(incident)):
        raise HTTPException(
            409,
            detail={
                "code": "STALE_INTERPRETATION",
                "message": "The event changed. Interpret and review the current version.",
            },
        )
    if incident.status not in {
        IncidentStatus.REVIEW_REQUIRED,
        IncidentStatus.NEEDS_CLARIFICATION,
        IncidentStatus.CONFIRMED,
        IncidentStatus.OPTIONS_READY,
        IncidentStatus.NO_FEASIBLE_SOLUTION,
        IncidentStatus.FAILED,
    }:
        raise HTTPException(409, detail="Review the interpretation before confirming it.")
    facts = canonical_incident_locks(event, payload.facts)
    problems = facts_problems(event, facts, report_for_gap_review(incident))
    if (incident.interpretation or {}).get("unsupported_requirements"):
        problems.append("Clarify the unsupported requirements in the report before confirming the facts.")
    if problems:
        raise HTTPException(
            422, detail={"code": "INCIDENT_CLARIFICATION_REQUIRED", "message": " ".join(problems)}
        )
    incident.confirmed_facts = facts.model_dump(mode="json")
    incident.activity_id = facts.activity_id
    incident.type = facts.type
    incident.status = IncidentStatus.CONFIRMED
    incident.error_code = None
    incident.error_message = None
    for proposal in db.scalars(select(Proposal).where(
        Proposal.incident_id == incident.id, Proposal.status == ProposalStatus.VALIDATED
    )):
        proposal.status = ProposalStatus.STALE
    db.commit()
    return incident


@router.post("/incidents/{incident_id}/generate")
async def generate_incident(
    incident_id: str, db: DBSession, manager: AIWorkflowUser, request: Request
):
    incident, event = _owned_incident(db, incident_id, manager.id)
    require_editable(event)
    _not_closed(incident)
    if not incident.confirmed_facts:
        raise HTTPException(
            409,
            detail={
                "code": "CONFIRMATION_REQUIRED",
                "message": "Confirm the extracted facts first.",
            },
        )
    if incident.interpretation_version != event.version or _analysis_needs_review(incident):
        raise HTTPException(
            409,
            detail={
                "code": "STALE_INTERPRETATION",
                "message": "Interpret and confirm against the current plan.",
            },
        )
    problems = facts_problems(event, IncidentFacts.model_validate(incident.confirmed_facts), report_for_gap_review(incident))
    if problems:
        raise HTTPException(422, detail={"code": "INCIDENT_CLARIFICATION_REQUIRED", "message": " ".join(problems)})
    _claim(db, incident, IncidentStatus.GENERATING)
    pipeline = orchestrator(request, "incident_resolver", event, incident.id)
    try:
        result = await pipeline.plan(
            db, event, "Find feasible recovery options for the confirmed facts.", incident
        )
        proposal_ids = {item.id for item in result["proposals"]}
        existing = db.scalars(
            select(Proposal).where(
                Proposal.incident_id == incident.id, Proposal.status == ProposalStatus.VALIDATED
            )
        ).all()
        for proposal in existing:
            if proposal.id not in proposal_ids:
                proposal.status = ProposalStatus.STALE
        incident.status = (
            IncidentStatus.OPTIONS_READY
            if proposal_ids
            else (
                IncidentStatus.NEEDS_CLARIFICATION
                if result["status"] == "NEEDS_CLARIFICATION"
                else IncidentStatus.NO_FEASIBLE_SOLUTION if result["status"] == "INFEASIBLE"
                else IncidentStatus.FAILED
            )
        )
        incident.error_code = result["status"] if not proposal_ids else None
        incident.error_message = (
            result.get("reason") or " ".join(result.get("questions", [])) or None
        )
        db.commit()
        return {
            **result,
            "incident": _incident_reads(db, event, [incident])[0],
            "simulated": pipeline.provider.simulated,
        }
    except (AIProviderError, HTTPException) as exc:
        error = (
            exc
            if isinstance(exc, AIProviderError)
            else AIProviderError(
                "STALE_INTERPRETATION", "The event changed. Review the incident again."
            )
        )
        pipeline.fail_incident(db, incident, error)
        raise


@router.get("/incidents/{incident_id}/proposals", response_model=list[ProposalRead])
def list_proposals(incident_id: str, db: DBSession, user: CurrentUser):
    incident, event = _owned_incident(db, incident_id, user.id, include_schedule=False)
    if incident.status == IncidentStatus.RESOLVED:
        eligibility = (Proposal.status == ProposalStatus.APPROVED,)
    elif (
        incident.status == IncidentStatus.OPTIONS_READY
        and incident.interpretation_version == event.version
        and incident.confirmed_facts
        and not _analysis_needs_review(incident)
    ):
        cutoff, _ = _proposal_window()
        eligibility = _current_recovery_plans(event, cutoff)
    else:
        return []
    return list(
        db.scalars(
            select(Proposal)
            .where(
                Proposal.incident_id == incident_id,
                *eligibility,
            )
            .order_by(Proposal.score, Proposal.title)
        )
    )


@router.post("/incidents/{incident_id}/cancel", response_model=IncidentRead)
def cancel_incident(incident_id: str, db: DBSession, manager: ManagerUser):
    incident, event = _owned_incident(db, incident_id, manager.id)
    require_editable(event)
    _not_closed(incident)
    _claim(db, incident, IncidentStatus.CANCELLED)
    return incident
