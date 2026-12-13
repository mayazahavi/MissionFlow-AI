from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException, Request, Response, status

from app.api.events import require_version
from app.dependencies import DBSession, ManagerUser, request_id
from app.models import (
    Activity,
    ActivityDependency,
    ActivityStatus,
    Assignment,
    Event,
    EventStatus,
    ResourceKind,
    new_id,
)
from app.schemas import (
    ActivityCreate,
    ActivityRead,
    ActivityUpdate,
    CrossActivityRules,
    ValidationResult,
    validate_activity_times,
)
from app.services.constraints import ConstraintService, as_utc, has_dependency_cycle
from app.services.events import (
    audit_change,
    owned_event,
    require_editable,
    save_validation,
    validate_readiness,
)
from app.services.planning_rules import rule_ids

router = APIRouter(prefix="/events/{event_id}/activities", tags=["activities"])
constraints = ConstraintService()


def _validate_references(event: Event, activity: Activity) -> None:
    resources = {resource.id: resource for resource in event.resources if resource.is_active}
    if activity.room_id and (
        activity.room_id not in resources or resources[activity.room_id].kind != ResourceKind.ROOM
    ):
        raise HTTPException(422, detail="Select an active room in this event")
    ids = [assignment.resource_id for assignment in activity.assignments]
    if len(ids) != len(set(ids)) or any(
        item not in resources or resources[item].kind == ResourceKind.ROOM for item in ids
    ):
        raise HTTPException(
            422, detail="Select distinct staff and equipment resources in this event"
        )
    activity_ids = {item.id for item in event.activities}
    if any(edge.predecessor_id not in activity_ids for edge in activity.predecessors):
        raise HTTPException(422, detail="Dependency activity does not belong to event")
    edges = [
        (edge.predecessor_id, edge.successor_id)
        for item in event.activities
        for edge in item.predecessors
    ]
    if len(edges) != len(set(edges)) or has_dependency_cycle(edges):
        raise HTTPException(
            422,
            detail={
                "code": "INVALID_DEPENDENCIES",
                "message": "Dependencies must be distinct and acyclic.",
            },
        )


def _assign_dependencies(event: Event, activity: Activity, dependencies) -> None:
    activity.predecessors = [
        ActivityDependency(
            event_id=event.id,
            predecessor_id=item.predecessor_id,
            successor_id=activity.id,
            minimum_gap_minutes=item.minimum_gap_minutes,
        )
        for item in dependencies
    ]


def _sync_duration(activity: Activity, stated_duration: int | None) -> None:
    if activity.starts_at is None or activity.ends_at is None:
        return
    seconds = (as_utc(activity.ends_at) - as_utc(activity.starts_at)).total_seconds()
    if stated_duration is not None and seconds != stated_duration * 60:
        raise HTTPException(
            422, detail="The duration must match the scheduled start and end times."
        )
    activity.duration_minutes = int(seconds / 60) if seconds % 60 == 0 else None


def _validate_operating_hours(event: Event, activity: Activity) -> None:
    if (
        activity.starts_at
        and activity.ends_at
        and (
            as_utc(activity.starts_at) < as_utc(event.starts_at)
            or as_utc(activity.ends_at) > as_utc(event.ends_at)
        )
    ):
        raise HTTPException(422, detail="Schedule the activity inside the event operating hours.")


def append_activity(_db: DBSession, event: Event, payload: ActivityCreate) -> Activity:
    if any(item.code == payload.code for item in event.activities):
        raise HTTPException(409, detail="Activity code already exists")
    activity = Activity(id=new_id(), **payload.model_dump(exclude={"assignments", "dependencies"}))
    _validate_operating_hours(event, activity)
    _sync_duration(activity, payload.duration_minutes)
    activity.assignments = [Assignment(**item.model_dump()) for item in payload.assignments]
    event.activities.append(activity)
    _assign_dependencies(event, activity, payload.dependencies)
    _validate_references(event, activity)
    return activity


def _activity(event: Event, activity_id: str) -> Activity:
    for item in event.activities:
        if item.id == activity_id:
            return item
    raise HTTPException(404, detail="Activity not found")


def _must_validate(event: Event) -> None:
    if event.status == EventStatus.LIVE:
        result = validate_readiness(event, constraints)
        if not result.feasible:
            raise HTTPException(
                422,
                detail={
                    "code": "SCHEDULE_CONFLICT",
                    "message": "The live schedule must stay feasible.",
                    "validation": result.model_dump(mode="json"),
                },
            )


def _record(activity: Activity) -> dict:
    return {
        **ActivityRead.model_validate(activity).model_dump(mode="json"),
        "dependencies": [
            {"predecessor_id": edge.predecessor_id, "minimum_gap_minutes": edge.minimum_gap_minutes}
            for edge in activity.predecessors
        ],
    }


@router.post("/validate", response_model=ValidationResult)
def validate_schedule(event_id: str, db: DBSession, manager: ManagerUser) -> ValidationResult:
    event = owned_event(db, event_id, manager.id)
    result = validate_readiness(event, constraints)
    if event.status in {EventStatus.DRAFT, EventStatus.READY}:
        save_validation(db, event, result.feasible)
    return result


@router.post("", response_model=ActivityRead, status_code=status.HTTP_201_CREATED)
def create_activity(
    event_id: str,
    payload: ActivityCreate,
    db: DBSession,
    manager: ManagerUser,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> ActivityRead:
    event = owned_event(db, event_id, manager.id)
    require_version(event, if_match)
    require_editable(event)
    activity = append_activity(db, event, payload)
    db.flush()
    _must_validate(event)
    audit_change(
        db,
        event,
        manager.id,
        "ACTIVITY_CREATED",
        [{"after": _record(activity)}],
        request_id(request),
    )
    db.commit()
    return ActivityRead.model_validate(activity)


@router.patch("/{activity_id}", response_model=ActivityRead)
def update_activity(
    event_id: str,
    activity_id: str,
    payload: ActivityUpdate,
    db: DBSession,
    manager: ManagerUser,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> ActivityRead:
    event = owned_event(db, event_id, manager.id)
    require_version(event, if_match)
    require_editable(event)
    activity = _activity(event, activity_id)
    if (payload.status == ActivityStatus.CANCELLED
            and activity.id in rule_ids(CrossActivityRules.model_validate(event.planning_rules or {}))):
        raise HTTPException(422, detail="Remove the saved scheduling requirements for this activity before cancelling it.")
    if activity.locked:
        raise HTTPException(
            422, detail={"code": "LOCKED_ACTIVITY", "message": "Locked activity cannot be edited"}
        )
    before = _record(activity)
    values = payload.model_dump(exclude_unset=True, exclude={"assignments", "dependencies"})
    for key, value in values.items():
        if value is None and key not in {"starts_at", "ends_at", "duration_minutes", "room_id"}:
            raise HTTPException(422, detail=f"Provide a value for {key}")
        setattr(activity, key, value)
    try:
        validate_activity_times(activity.starts_at, activity.ends_at, activity.locked)
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from exc
    _validate_operating_hours(event, activity)
    _sync_duration(activity, payload.duration_minutes)
    if payload.assignments is not None:
        activity.assignments.clear()
        db.flush()
        activity.assignments = [Assignment(**item.model_dump()) for item in payload.assignments]
    if payload.dependencies is not None:
        activity.predecessors.clear()
        db.flush()
        _assign_dependencies(event, activity, payload.dependencies)
    if activity.status == ActivityStatus.CANCELLED and any(
        edge.predecessor_id == activity.id
        for row in event.activities
        if row.status != ActivityStatus.CANCELLED
        for edge in row.predecessors
    ):
        raise HTTPException(422, detail="Remove dependencies on this activity before cancelling it")
    _validate_references(event, activity)
    _must_validate(event)
    db.flush()
    after = _record(activity)
    if before != after:
        audit_change(
            db,
            event,
            manager.id,
            "ACTIVITY_UPDATED",
            [{"before": before, "after": after}],
            request_id(request),
        )
        db.commit()
    return ActivityRead.model_validate(activity)


@router.delete("/{activity_id}", status_code=204, response_class=Response)
def delete_activity(
    event_id: str,
    activity_id: str,
    db: DBSession,
    manager: ManagerUser,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> Response:
    event = owned_event(db, event_id, manager.id)
    require_version(event, if_match)
    require_editable(event)
    activity = _activity(event, activity_id)
    if activity.id in rule_ids(CrossActivityRules.model_validate(event.planning_rules or {})):
        raise HTTPException(422, detail="Remove the saved scheduling requirements for this activity before deleting it.")
    if activity.locked or activity.successors:
        raise HTTPException(
            422,
            detail={
                "code": "ACTIVITY_PROTECTED",
                "message": "The activity is locked or has dependent activities.",
            },
        )
    before = _record(activity)
    event.activities.remove(activity)
    _must_validate(event)
    audit_change(
        db, event, manager.id, "ACTIVITY_DELETED", [{"before": before}], request_id(request)
    )
    db.commit()
    return Response(status_code=204)
