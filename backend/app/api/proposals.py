from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import select, update

from app.ai.language import ResponsePreference, response_preference
from app.api.planning import orchestrator
from app.dependencies import DBSession, ManagerUser
from app.models import Event, Incident, IncidentStatus, Proposal, ProposalStatus
from app.schemas import ApprovalRequest, ApprovalResponse, ProposalRead
from app.services.approval import ApprovalError, ApprovalService
from app.services.constraints import ConstraintService
from app.services.events import owned_event, require_editable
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
    proposal_id: str, request: Request, db: DBSession, manager: ManagerUser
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
    if event.version != proposal.base_version or proposal.status != ProposalStatus.VALIDATED:
        raise HTTPException(409, detail="Generate a new proposal on the current event version.")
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
    proposal.explanation = narrative.summary
    proposal.agent_metadata = {
        **proposal.agent_metadata,
        "tradeoffs": narrative.tradeoffs,
        "narration_error": None,
    }
    db.commit()
    return proposal
