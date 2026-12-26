from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import joinedload

from app.dependencies import CurrentUser, DBSession, ManagerUser, request_id
from app.models import (
    Activity,
    ActivityStatus,
    AuditEvent,
    Event,
    EventStatus,
    ResourceKind,
    User,
    Venue,
    new_id,
)
from app.schemas import (
    AuditRead,
    CrossActivityRules,
    EventRead,
    EventSave,
    EventSnapshot,
    EventUpdate,
)
from app.services.constraints import ConstraintService, as_utc, has_dependency_cycle
from app.services.events import (
    audit_change,
    build_snapshot,
    creation_receipt,
    event_read,
    owned_event,
    require_editable,
    unique_slug,
    validate_readiness,
)
from app.services.planning_rules import map_rules, rule_ids, rule_room_ids

router = APIRouter(prefix="/events", tags=["events"])
constraints = ConstraintService()


def require_version(event: Event, if_match: str | None) -> int:
    if if_match is None:
        raise HTTPException(
            428, detail={"code": "VERSION_REQUIRED", "message": "Supply the event version."}
        )
    try:
        version = int(if_match.removeprefix("W/").strip('"'))
    except ValueError as exc:
        raise HTTPException(400, detail="If-Match must contain an integer version") from exc
    if version != event.version:
        raise HTTPException(
            409,
            detail={
                "code": "STALE_EVENT_VERSION",
                "message": "The event changed. Refresh and try again.",
                "current_version": event.version,
            },
        )
    return version


@router.get("", response_model=list[EventRead])
def list_events(db: DBSession, user: CurrentUser) -> list[EventRead]:
    activity_count = (
        select(func.count(Activity.id))
        .where(Activity.event_id == Event.id)
        .correlate(Event)
        .scalar_subquery()
    )
    query = (
        select(Event, activity_count)
        .where(Event.created_by_id == user.id)
        .options(joinedload(Event.venues))
        .order_by(Event.starts_at.desc())
    )
    return [event_read(item, activity_count=count) for item, count in db.execute(query).unique()]


@router.post("", response_model=EventRead, status_code=status.HTTP_201_CREATED)
def create_event(
    payload: EventSave,
    db: DBSession,
    manager: ManagerUser,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> EventRead:
    from app.api.activities import append_activity
    from app.api.resources import append_resource
    existing, event_id = creation_receipt(
        db, manager.id, "event", idempotency_key, payload.model_dump_json()
    )
    if existing:
        return event_read(owned_event(db, existing, manager.id))
    if payload.status != EventStatus.DRAFT:
        raise HTTPException(422, detail="New events must start as drafts")
    event = Event(
        id=event_id,
        name=payload.name,
        slug=unique_slug(db, payload.name),
        description=payload.description,
        timezone=payload.timezone,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        expected_attendance=payload.expected_attendance,
        status=EventStatus.DRAFT,
        created_by_id=manager.id,
        version=1,
    )
    if payload.venue:
        event.venues.append(Venue(**payload.venue.model_dump()))
    db.add(event)
    db.flush()
    for resource in payload.resources:
        append_resource(event, resource)
    for activity in payload.activities:
        append_activity(db, event, activity)
    ids = {activity.code: activity.id for activity in event.activities}
    room_ids = {resource.code: resource.id for resource in event.resources if resource.kind == ResourceKind.ROOM}
    if (rule_ids(payload.planning_rules) - ids.keys() or rule_room_ids(payload.planning_rules) - room_ids.keys()
            or any(row.preserve for row in payload.planning_rules.constraints)):
        raise HTTPException(
            422, detail="Use confirmed rooms and activities in the draft. Fix an existing session after scheduling it."
        )
    stored_rules = map_rules(payload.planning_rules, ids, room_ids)
    if has_dependency_cycle(
        (row.predecessor_id, row.successor_id) for row in stored_rules.dependencies
    ) or any(row.activity_id == row.other_activity_id for row in stored_rules.non_overlap):
        raise HTTPException(
            422, detail="Scheduling requirements contain contradictory activity relationships."
        )
    event.planning_rules = stored_rules.model_dump(mode="json")
    audit_change(
        db,
        event,
        manager.id,
        "EVENT_CREATED",
        [
            {
                "after": payload.model_dump(mode="json"),
            }
        ],
        request_id(request),
        create=True,
    )
    db.commit()
    return event_read(event)


@router.get("/{event_id}/snapshot", response_model=EventSnapshot)
def get_snapshot(event_id: str, db: DBSession, user: CurrentUser) -> EventSnapshot:
    return build_snapshot(owned_event(db, event_id, user.id), constraints)


@router.patch("/{event_id}/planning-rules", response_model=EventRead)
def update_planning_rules(
    event_id: str, payload: CrossActivityRules, db: DBSession, manager: ManagerUser, request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> EventRead:
    event = owned_event(db, event_id, manager.id)
    require_version(event, if_match)
    require_editable(event)
    activities = {row.id for row in event.activities if row.status != ActivityStatus.CANCELLED}
    rooms = {row.id for row in event.resources if row.is_active and row.kind == ResourceKind.ROOM}
    if (rule_ids(payload) - activities or rule_room_ids(payload) - rooms or any(row.preserve for row in payload.constraints)):
        raise HTTPException(422, detail="Use active activities and rooms and explicit times for fixed requirements.")
    edges = [*payload.dependencies, *(edge for row in event.activities for edge in row.predecessors)]
    if has_dependency_cycle((row.predecessor_id, row.successor_id) for row in edges) or any(
        row.activity_id == row.other_activity_id for row in payload.non_overlap
    ):
        raise HTTPException(422, detail="The saved requirements contain contradictory activity relationships.")
    before = event.planning_rules or {}
    after = payload.model_dump(mode="json")
    if CrossActivityRules.model_validate(before) != payload:
        event.planning_rules = after
        if event.status == EventStatus.LIVE:
            _require_ready(event)
        audit_change(db, event, manager.id, "PLANNING_RULES_UPDATED", [{"fields": {
            "planning_rules": {"before": before, "after": after},
        }}], request_id(request), origin="settings")
        db.commit()
    return event_read(event)


@router.patch("/{event_id}", response_model=EventRead)
def update_event(
    event_id: str,
    payload: EventUpdate,
    db: DBSession,
    manager: ManagerUser,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> EventRead:
    event = owned_event(db, event_id, manager.id)
    require_version(event, if_match)
    require_editable(event)
    values = payload.model_dump(exclude_unset=True, exclude={"venue", "status"})
    if "status" in payload.model_fields_set or any(
        value is None for key, value in values.items() if key != "expected_attendance"
    ):
        raise HTTPException(
            422, detail="Use lifecycle actions to change status and supply valid event fields."
        )
    if as_utc(values.get("ends_at", event.ends_at)) <= as_utc(
        values.get("starts_at", event.starts_at)
    ):
        raise HTTPException(422, detail="End must be after start")
    before = event_read(event).model_dump(mode="json")
    for key, value in values.items():
        setattr(event, key, value)
    if "venue" in payload.model_fields_set:
        if payload.venue and event.venues:
            for key, value in payload.venue.model_dump().items():
                setattr(event.venues[0], key, value)
        elif payload.venue:
            event.venues.append(Venue(id=new_id(), **payload.venue.model_dump()))
        elif not any(resource.venue_id for resource in event.resources):
            event.venues.clear()
        else:
            raise HTTPException(422, detail="Reassign venue resources before clearing the venue")
    if event.status == EventStatus.LIVE:
        _require_ready(event)
    after = event_read(event).model_dump(mode="json")
    fields = {
        key: {"before": before[key], "after": after[key]}
        for key in after
        if before[key] != after[key]
    }
    if fields:
        audit_change(
            db,
            event,
            manager.id,
            "EVENT_UPDATED",
            [{"fields": fields}],
            request_id(request),
            origin="settings",
        )
        db.commit()
    return event_read(event)


def _require_ready(event: Event) -> None:
    result = validate_readiness(event, constraints)
    if not result.feasible:
        raise HTTPException(
            422,
            detail={
                "code": "SCHEDULE_CONFLICT",
                "message": "Resolve the schedule violations first.",
                "validation": result.model_dump(mode="json"),
            },
        )


@router.post("/{event_id}/activate", response_model=EventRead)
@router.post("/{event_id}/complete", response_model=EventRead)
@router.post("/{event_id}/archive", response_model=EventRead)
def transition_event(
    event_id: str,
    db: DBSession,
    manager: ManagerUser,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> EventRead:
    event = owned_event(db, event_id, manager.id)
    require_version(event, if_match)
    current = event_read(event).status
    action = request.url.path.rsplit("/", 1)[1]
    allowed, target = {
        "activate": ({EventStatus.READY}, EventStatus.LIVE),
        "complete": ({EventStatus.LIVE}, EventStatus.COMPLETED),
        "archive": (
            {EventStatus.DRAFT, EventStatus.READY, EventStatus.COMPLETED},
            EventStatus.ARCHIVED,
        ),
    }[action]
    if current not in allowed:
        raise HTTPException(
            409,
            detail={
                "code": "INVALID_LIFECYCLE_TRANSITION",
                "message": "This action is unavailable at the current stage.",
            },
        )
    if target == EventStatus.LIVE:
        _require_ready(event)
    event.status = target
    audit_change(
        db,
        event,
        manager.id,
        f"EVENT_{target.value}",
        [
            {"fields": {"status": {"before": current, "after": target}}},
        ],
        request_id(request),
        origin="activation" if action == "activate" else "settings",
    )
    db.commit()
    return event_read(event)


@router.get("/{event_id}/history", response_model=list[AuditRead])
def history(event_id: str, db: DBSession, user: CurrentUser) -> list[AuditRead]:
    owned_event(db, event_id, user.id, include_schedule=False)
    return [
        AuditRead.model_validate(row).model_copy(update={"actor_name": name})
        for row, name in db.execute(
            select(AuditEvent, User.full_name)
            .join(User, User.id == AuditEvent.actor_id)
            .where(AuditEvent.event_id == event_id)
            .order_by(AuditEvent.created_at.desc(), AuditEvent.new_version.desc(), AuditEvent.id.desc())
        )
    ]
