from __future__ import annotations

import re
from datetime import UTC, datetime
from hashlib import sha256

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models import (
    Activity,
    ActivityStatus,
    AuditEvent,
    CreationReceipt,
    Event,
    EventStatus,
    new_id,
)
from app.schemas import (
    ActivityRead,
    DependencyRead,
    EventRead,
    EventSnapshot,
    ResourceRead,
    Violation,
)
from app.services.constraints import ConstraintService, capacity_segments

TERMINAL = {EventStatus.COMPLETED, EventStatus.ARCHIVED}


def load_event(
    db: Session, event_id: str, owner_id: str | None = None, *, include_schedule: bool = True
) -> Event | None:
    query = select(Event).where(Event.id == event_id).execution_options(populate_existing=True)
    if include_schedule:
        # Join small collections only. Keep independent collections separate to
        # avoid multiplying rows across activities, resources and incidents.
        query = query.options(
            joinedload(Event.venues),
            selectinload(Event.resources),
            selectinload(Event.incidents),
            selectinload(Event.activities).joinedload(Activity.assignments),
            selectinload(Event.activities).selectinload(Activity.predecessors),
        )
    if owner_id is not None:
        query = query.where(Event.created_by_id == owner_id)
    return db.scalars(query).unique().one_or_none()


def owned_event(
    db: Session, event_id: str, owner_id: str, *, include_schedule: bool = True
) -> Event:
    event = load_event(db, event_id, owner_id, include_schedule=include_schedule)
    if event is None:
        raise HTTPException(404, detail="Event not found")
    return event


def require_editable(event: Event) -> None:
    if event.status in TERMINAL:
        raise HTTPException(
            409, detail={"code": "EVENT_READ_ONLY", "message": "This event is read-only."}
        )


def unique_slug(_db: Session, name: str) -> str:
    # Use an independent suffix so concurrent registrations can create identically named events.
    import re

    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "event"
    return f"{base[:143]}-{new_id()}"


def event_read(event: Event, *, activity_count: int | None = None) -> EventRead:
    status = event.status
    if status in {EventStatus.DRAFT, EventStatus.READY}:
        status = (
            EventStatus.READY if event.validated_version == event.version else EventStatus.DRAFT
        )
    return EventRead.model_validate(event).model_copy(
        update={
            "status": status,
            "activity_count": len(event.activities) if activity_count is None else activity_count,
        }
    )


def validate_readiness(event: Event, constraints: ConstraintService, changes=()):
    result = constraints.validate_event(event, changes)
    if not any(activity.status != ActivityStatus.CANCELLED for activity in event.activities):
        result.violations.append(
            Violation(rule_id="C5", code="EMPTY_SCHEDULE", message="Add at least one activity.")
        )
        result.feasible = False
    return result


def save_validation(db: Session, event: Event, feasible: bool) -> None:
    result = db.execute(
        update(Event)
        .where(Event.id == event.id, Event.version == event.version)
        .values(validated_version=event.version if feasible else None)
    )
    if result.rowcount != 1:
        raise HTTPException(
            409,
            detail={
                "code": "STALE_EVENT_VERSION",
                "message": "The schedule changed during validation.",
            },
        )
    db.commit()


def audit_change(
    db: Session,
    event: Event,
    actor_id: str,
    action: str,
    diff: list,
    request_id: str | None,
    *,
    origin: str = "manual",
    create: bool = False,
    incident_id: str | None = None,
) -> None:
    old_version = 0 if create else event.version
    if not create:
        event.version += 1
        event.updated_at = datetime.now(UTC)
    db.add(
        AuditEvent(
            event_id=event.id,
            actor_id=actor_id,
            action=action,
            origin=origin,
            old_version=old_version,
            new_version=event.version,
            diff=diff,
            request_id=request_id,
            incident_id=incident_id,
        )
    )


def build_snapshot(event: Event, constraints: ConstraintService) -> EventSnapshot:
    schedule = constraints.snapshot(event)
    dependency_by_id = {
        edge.id: edge for activity in event.activities for edge in activity.predecessors
    }
    return EventSnapshot(
        planning_rules=event.planning_rules or {},
        event=event_read(event),
        resources=[
            ResourceRead.model_validate(item).model_copy(update={
                "effective_capacity": capacity_segments(item, schedule.starts_at, schedule.ends_at, schedule.closures),
            }) for item in event.resources
        ],
        activities=[ActivityRead.model_validate(item) for item in event.activities],
        dependencies=[
            DependencyRead.model_validate(item)
            for item in sorted(dependency_by_id.values(), key=lambda edge: edge.id)
        ],
        validation=constraints.validate_snapshot(schedule),
    )


def creation_receipt(
    db: Session, owner_id: str, scope: str, key: str | None, payload: str
) -> tuple[str | None, str | None]:
    if key is None:
        return None, None
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", key):
        raise HTTPException(422, detail="Use a valid Idempotency-Key.")
    fingerprint = sha256(payload.encode()).hexdigest()
    object_id = new_id()
    insert = postgres_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    # Claim the key and create the referenced record in the same transaction.
    claim = (
        insert(CreationReceipt)
        .values(owner_id=owner_id, scope=scope, key=key, fingerprint=fingerprint, object_id=object_id)
        .on_conflict_do_nothing(index_elements=["owner_id", "scope", "key"])
        .returning(CreationReceipt.object_id)
    )
    # PostgreSQL's ORM INSERT result does not reliably expose affected row count.
    claimed_id = db.execute(claim).scalar_one_or_none()
    if claimed_id is not None:
        return None, claimed_id
    existing = db.get(CreationReceipt, (owner_id, scope, key))
    if existing is None:
        raise HTTPException(409, detail={"code": "WRITE_CONFLICT", "message": "Retry this save."})
    if existing.fingerprint != fingerprint:
        raise HTTPException(
            409,
            detail={
                "code": "IDEMPOTENCY_CONFLICT",
                "message": "This submission key was already used with different data.",
            },
        )
    return existing.object_id, None
