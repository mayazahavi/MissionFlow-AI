from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Header, HTTPException, Request
from sqlalchemy import select

from app.ai.contracts import ClarifyDraft, DraftContent, DraftUpdate, NarrativeInput, SchedulePrompt
from app.ai.draft_merge import refresh_draft_checks
from app.ai.orchestrator import AIOrchestrator
from app.ai.providers import build_provider, execution_scope
from app.ai.workspace_assistant import (
    AssistantQuestion,
    AssistantReply,
    ConversationDetail,
    ConversationSummary,
)
from app.api.events import list_events, require_version
from app.config import get_settings
from app.dependencies import AIWorkflowUser, DBSession, ManagerUser
from app.models import AssistantConversation, EventDraft, Proposal, ProposalStatus
from app.schemas import ProposalRead
from app.services.assistant_context import event_context, portfolio_context
from app.services.assistant_history import (
    conversation_history,
    conversations_for,
    messages_for,
    owned_conversation,
    save_exchange,
)
from app.services.constraints import ConstraintService
from app.services.events import owned_event, require_editable

router = APIRouter(tags=["planning"])


def orchestrator(
    request: Request, workflow: str, event=None, incident_id: str | None = None
) -> AIOrchestrator:
    execution_scope.set(
        {
            "workflow": workflow,
            "event_id": event.id if event else None,
            "event_version": event.version if event else None,
            "incident_id": incident_id,
        }
    )
    settings = get_settings()
    if workflow == "workspace_assistant":
        # A chat turn has a single shared quota charge. Only the user can retry it.
        settings = settings.model_copy(update={"ai_max_retries": 0})
    pipeline = AIOrchestrator(build_provider(settings), ConstraintService(), settings)
    pipeline.start(request.state.request_id)
    return pipeline


@router.get("/assistant/conversations", response_model=list[ConversationSummary])
def list_conversations(db: DBSession, manager: ManagerUser, event_id: str | None = None):
    if event_id is not None:
        owned_event(db, event_id, manager.id, include_schedule=False)
    return db.scalars(
        conversations_for(manager.id, event_id).order_by(
            AssistantConversation.updated_at.desc(), AssistantConversation.id.desc()
        )
    ).all()


@router.get("/assistant/conversations/{conversation_id}", response_model=ConversationDetail)
def read_conversation(
    conversation_id: str, db: DBSession, manager: ManagerUser, event_id: str | None = None
):
    conversation = owned_conversation(db, manager.id, event_id, conversation_id)
    return {
        **ConversationSummary.model_validate(conversation).model_dump(),
        "messages": messages_for(db, conversation.id),
    }


@router.delete("/assistant/conversations/{conversation_id}", status_code=204)
def delete_conversation(
    conversation_id: str, db: DBSession, manager: ManagerUser, event_id: str | None = None
):
    conversation = owned_conversation(db, manager.id, event_id, conversation_id)
    db.delete(conversation)
    db.commit()


@router.post("/assistant", response_model=AssistantReply, response_model_exclude_none=True)
async def ask_assistant(
    payload: AssistantQuestion, db: DBSession, manager: AIWorkflowUser, request: Request
) -> AssistantReply:
    event = owned_event(db, payload.event_id, manager.id) if payload.event_id else None
    conversation = conversation_history(db, manager.id, payload)
    pipeline = orchestrator(request, "workspace_assistant", event)
    facts = portfolio_context(list_events(db, manager))
    if event is not None:
        facts["current_event"] = event_context(event, pipeline.constraints)
    # Release the read transaction while Gemini is working. The versioned write
    # rejects a conversation changed or deleted during the model call.
    db.commit()
    answer = await pipeline.workspace_assistant.respond(payload, facts)
    if payload.base_version is None:
        return AssistantReply(**answer.model_dump())
    conversation = save_exchange(db, manager.id, payload, answer, conversation)
    return AssistantReply(
        **answer.model_dump(), conversation=ConversationSummary.model_validate(conversation)
    )


def _draft(db: DBSession, draft_id: str, owner_id: str) -> EventDraft:
    row = db.scalar(
        select(EventDraft).where(EventDraft.id == draft_id, EventDraft.owner_id == owner_id)
    )
    if row is None:
        raise HTTPException(404, detail="Draft not found")
    return row


@router.post("/event-drafts/interpret")
async def interpret_event(
    payload: NarrativeInput, db: DBSession, manager: AIWorkflowUser, request: Request
):
    pipeline = orchestrator(request, "event_creator")
    content = await pipeline.create_draft(payload.text)
    draft = EventDraft(owner_id=manager.id, content=content.model_dump(mode="json"))
    db.add(draft)
    db.commit()
    return {"id": draft.id, "version": draft.version, "draft": content}


@router.get("/event-drafts/{draft_id}")
def read_draft(draft_id: str, db: DBSession, manager: ManagerUser):
    row = _draft(db, draft_id, manager.id)
    return {"id": row.id, "version": row.version, "draft": refresh_draft_checks(DraftContent.model_validate(row.content))}


@router.patch("/event-drafts/{draft_id}")
def save_event_draft(draft_id: str, payload: DraftUpdate, db: DBSession, manager: ManagerUser):
    row = _draft(db, draft_id, manager.id)
    if row.version != payload.base_version:
        raise HTTPException(409, detail="Refresh the draft before saving edits.")
    saved = DraftContent.model_validate(row.content)
    updated = refresh_draft_checks(payload.draft.model_copy(update={"response_preference": saved.response_preference}))
    row.content = updated.model_dump(mode="json")
    db.commit()
    return {"id": row.id, "version": row.version, "draft": updated}


@router.post("/event-drafts/{draft_id}/clarify")
async def clarify_event(
    draft_id: str, payload: ClarifyDraft, db: DBSession, manager: AIWorkflowUser, request: Request
):
    row = _draft(db, draft_id, manager.id)
    if row.version != payload.base_version:
        raise HTTPException(409, detail="Refresh the draft before adding answers.")
    saved = DraftContent.model_validate(row.content)
    updated = await orchestrator(request, "event_creator").create_draft(
        payload.text, payload.draft, saved
    )
    current_version = db.scalar(
        select(EventDraft.version)
        .where(EventDraft.id == draft_id, EventDraft.owner_id == manager.id)
        .with_for_update()
    )
    if current_version != payload.base_version:
        raise HTTPException(409, detail="Refresh the draft before adding answers.")
    old = payload.draft.model_dump(mode="json")
    row.content = updated.model_dump(mode="json")
    db.commit()
    return {
        "id": row.id,
        "version": row.version,
        "draft": updated,
        "changed_fields": [
            key for key in DraftContent.model_fields if row.content[key] != old[key]
        ],
    }


@router.post("/events/{event_id}/schedule/plan")
async def plan_schedule(
    event_id: str,
    payload: SchedulePrompt,
    db: DBSession,
    manager: AIWorkflowUser,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
):
    event = owned_event(db, event_id, manager.id)
    require_editable(event)
    require_version(event, if_match)
    result = await orchestrator(request, "schedule_planner", event).plan(
        db, event, payload.text, prior_language=payload.previous_response_preference,
    )
    db.commit()
    return result


@router.get("/events/{event_id}/schedule/proposals", response_model=list[ProposalRead])
def schedule_previews(event_id: str, db: DBSession, manager: ManagerUser):
    event = owned_event(db, event_id, manager.id, include_schedule=False)
    cutoff = datetime.now(UTC) - timedelta(hours=get_settings().proposal_expiry_hours)
    return list(
        db.scalars(
            select(Proposal)
            .where(
                Proposal.event_id == event.id,
                Proposal.kind == "schedule",
                Proposal.status == ProposalStatus.VALIDATED,
                Proposal.base_version == event.version,
                Proposal.created_at >= cutoff,
            )
            .order_by(Proposal.created_at.desc())
            .limit(10)
        )
    )
