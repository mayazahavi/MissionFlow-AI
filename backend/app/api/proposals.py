from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import select, update

from app.ai.language import ResponsePreference, response_preference
from app.api.planning import orchestrator
from app.config import get_settings
from app.dependencies import AIWorkflowUser, DBSession, ManagerUser
from app.models import Event, Incident, IncidentStatus, Proposal, ProposalStatus
from app.schemas import ApprovalRequest, ApprovalResponse, ProposalRead
from app.services.approval import ApprovalError, ApprovalService
from app.services.constraints import ConstraintService, as_utc
from app.services.events import TERMINAL, owned_event, require_editable
from app.services.plan_description import human_diff

router = APIRouter(tags=["proposals"])


@router.post("/proposals/{proposal_id}/reject", response_model=ProposalRead)
def reject_proposal(proposal_id: str, db: DBSession, manager: ManagerUser):
    proposal = db.scalar(
        select(Proposal)
        .join(Event, Event.id == Proposal.event_id)
        .where(Proposal.id == proposal_id, Event.created_by_id == manager.id)
    )
    if proposal is None:
        raise HTTPException(404, detail="Proposal not found")
    event = owned_event(db, proposal.event_id, manager.id)
    require_editable(event)
    if proposal.status != ProposalStatus.VALIDATED or proposal.base_version != event.version:
        raise HTTPException(409, detail="This proposal is no longer open for review.")
    changed = db.execute(
        update(Proposal)
        .where(Proposal.id == proposal.id, Proposal.status == ProposalStatus.VALIDATED)
        .values(status=ProposalStatus.REJECTED)
    )
    if changed.rowcount != 1:
        raise HTTPException(409, detail="This proposal is no longer open for review.")
    if proposal.incident_id:
        incident = db.get(Incident, proposal.incident_id)
        remaining = db.scalar(
            select(Proposal.id)
            .where(
                Proposal.incident_id == proposal.incident_id,
                Proposal.status == ProposalStatus.VALIDATED,
                Proposal.base_version == event.version,
            )
            .limit(1)
        )
        if incident and incident.status == IncidentStatus.OPTIONS_READY and remaining is None:
            incident.status = IncidentStatus.CONFIRMED
    db.commit()
    return ProposalRead.model_validate(proposal)


@router.post("/proposals/{proposal_id}/approve", response_model=ApprovalResponse)
@router.post("/schedule-proposals/{proposal_id}/approve", response_model=ApprovalResponse)
def approve_proposal(
    proposal_id: str,
    payload: ApprovalRequest,
    request: Request,
    db: DBSession,
    manager: ManagerUser,
) -> ApprovalResponse:
    service = ApprovalService(ConstraintService())
    try:
        return service.approve(
            db,
            proposal_id=proposal_id,
            base_version=payload.base_version,
            actor=manager,
            kind="schedule" if "/schedule-proposals/" in request.url.path else "recovery",
            request_id=getattr(request.state, "request_id", None),
        )
    except ApprovalError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": str(exc)},
        ) from exc


@router.post("/proposals/{proposal_id}/explain", response_model=ProposalRead)
async def retry_explanation(
    proposal_id: str, request: Request, db: DBSession, manager: AIWorkflowUser
):
    proposal = db.scalar(
        select(Proposal)
        .join(Event, Event.id == Proposal.event_id)
        .where(
            Proposal.id == proposal_id,
            Event.created_by_id == manager.id,
        )
    )
    if proposal is None:
        raise HTTPException(404, detail="Proposal not found")
    event = owned_event(db, proposal.event_id, manager.id)
    require_editable(event)
    stale = {
        "code": "STALE_PROPOSAL",
        "message": "Generate a new proposal on the current event version.",
    }
    lifetime = timedelta(hours=get_settings().proposal_expiry_hours)
    if (event.version != proposal.base_version or proposal.status != ProposalStatus.VALIDATED
            or as_utc(proposal.created_at) + lifetime <= datetime.now(UTC)):
        raise HTTPException(409, detail=stale)
    if proposal.explanation and not proposal.agent_metadata.get("narration_error"):
        return proposal
    impact = {key: value for key, value in proposal.impact.items() if key != "diff"}
    pipeline = orchestrator(
        request, "proposal_explanation", event, proposal.incident_id
    )
    response_preference.set(ResponsePreference.model_validate(proposal.agent_metadata.get("response_preference") or {}))
    narrative = await pipeline.impact_agent.run(
        human_diff(event, proposal.impact.get("diff", [])),
        impact,
    )
    current_event = (
        select(Event.id)
        .where(Event.id == proposal.event_id, Event.created_by_id == manager.id,
               Event.version == proposal.base_version, Event.status.not_in(TERMINAL))
        .with_for_update()
    )
    changed = db.execute(
        update(Proposal)
        .where(
            Proposal.id == proposal.id,
            Proposal.status == ProposalStatus.VALIDATED,
            Proposal.created_at > datetime.now(UTC) - lifetime,
            Proposal.event_id.in_(current_event),
        )
        .values(explanation=narrative.summary, agent_metadata={
            **proposal.agent_metadata, "tradeoffs": narrative.tradeoffs, "narration_error": None,
        })
    )
    if changed.rowcount != 1:
        raise HTTPException(409, detail=stale)
    db.commit()
    db.refresh(proposal)
    return proposal
