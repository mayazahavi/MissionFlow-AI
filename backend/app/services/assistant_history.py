from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.workspace_assistant import AssistantAnswer, AssistantQuestion, Exchange
from app.models import AssistantConversation, AssistantExchange, utcnow


def conversations_for(owner_id: str, event_id: str | None):
    return select(AssistantConversation).where(
        AssistantConversation.owner_id == owner_id,
        AssistantConversation.event_id == event_id,
    )


def owned_conversation(
    db: Session, owner_id: str, event_id: str | None, conversation_id: str
) -> AssistantConversation:
    conversation = db.scalar(
        conversations_for(owner_id, event_id).where(AssistantConversation.id == conversation_id)
    )
    if conversation is None:
        raise HTTPException(404, detail="Conversation not found.")
    return conversation


def messages_for(db: Session, conversation_id: str) -> list[AssistantExchange]:
    return list(
        db.scalars(
            select(AssistantExchange)
            .where(AssistantExchange.conversation_id == conversation_id)
            .order_by(AssistantExchange.sequence)
        )
    )


def conversation_history(
    db: Session, owner_id: str, payload: AssistantQuestion
) -> AssistantConversation | None:
    if not payload.conversation_id:
        return None
    conversation = owned_conversation(db, owner_id, payload.event_id, payload.conversation_id)
    if conversation.version != payload.base_version:
        raise HTTPException(409, detail="This conversation changed. Reopen it before sending.")
    recent = db.scalars(
        select(AssistantExchange)
        .where(AssistantExchange.conversation_id == conversation.id)
        .order_by(AssistantExchange.sequence.desc())
        .limit(3)
    ).all()
    payload.history = [
        Exchange(question=item.question, answer=item.answer) for item in reversed(recent)
    ]
    return conversation


def save_exchange(
    db: Session,
    owner_id: str,
    payload: AssistantQuestion,
    reply: AssistantAnswer,
    conversation: AssistantConversation | None,
) -> AssistantConversation:
    if conversation is None:
        title = " ".join(payload.question.split())
        conversation = AssistantConversation(
            owner_id=owner_id,
            event_id=payload.event_id,
            title=title if len(title) <= 100 else title[:99] + "…",
        )
        db.add(conversation)
    else:
        conversation.version += 1
        conversation.updated_at = utcnow()
    # Check the version before inserting a message, including after a concurrent delete.
    db.flush()
    db.add(
        AssistantExchange(
            conversation_id=conversation.id,
            sequence=conversation.version,
            question=payload.question,
            answer=reply.answer,
            destination=reply.destination,
        )
    )
    db.commit()
    return conversation
