from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Header, HTTPException, Request, Response, status

from app.api.events import require_version
from app.dependencies import CurrentUser, DBSession, ManagerUser, request_id
from app.models import Event, EventStatus, IncidentStatus, Resource, ResourceKind
from app.schemas import CrossActivityRules, ResourceCreate, ResourceOutage, ResourceRead
from app.services.constraints import ConstraintService
from app.services.events import audit_change, owned_event, require_editable
from app.services.planning_rules import rule_room_ids

router = APIRouter(prefix="/events/{event_id}/resources", tags=["resources"])
constraints = ConstraintService()


def _resource_values(event: Event, payload: ResourceCreate, existing_id: str | None = None) -> dict:
    if payload.venue_id and not any(venue.id == payload.venue_id for venue in event.venues):
        raise HTTPException(422, detail="Venue does not belong to event")
    if payload.kind == ResourceKind.ROOM and payload.capacity is None:
        raise HTTPException(422, detail="Room capacity is required")
    if any(
        resource.id != existing_id and resource.code == payload.code for resource in event.resources
    ):
        raise HTTPException(409, detail="Resource code already exists")
    values = payload.model_dump(exclude={"availability", "metadata"})
    values["availability"] = [window.model_dump(mode="json") for window in payload.availability]
    values["metadata_json"] = payload.metadata
    return values


def append_resource(event: Event, payload: ResourceCreate) -> Resource:
    resource = Resource(**_resource_values(event, payload))
    event.resources.append(resource)
    return resource


def _resource(event: Event, resource_id: str) -> Resource:
    for item in event.resources:
        if item.id == resource_id:
            return item
    raise HTTPException(404, detail="Resource not found")


def _validate_published(event: Event) -> None:
    if event.status == EventStatus.LIVE:
        result = constraints.validate_event(event)
        if not result.feasible:
            raise HTTPException(
                422,
                detail={
                    "code": "SCHEDULE_CONFLICT",
                    "message": "The change conflicts with the live schedule.",
                    "validation": result.model_dump(mode="json"),
                },
            )


@router.get("", response_model=list[ResourceRead])
def list_resources(event_id: str, db: DBSession, user: CurrentUser) -> list[ResourceRead]:
    return [
        ResourceRead.model_validate(item)
        for item in owned_event(db, event_id, user.id, include_schedule=False).resources
    ]


@router.post("/{resource_id}/outages/{incident_id}/restore", response_model=ResourceRead)
def restore_resource(
    event_id: str,
    resource_id: str,
    incident_id: str,
    db: DBSession,
    manager: ManagerUser,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> ResourceRead:
    event = owned_event(db, event_id, manager.id)
    require_version(event, if_match)
    require_editable(event)
    resource = _resource(event, resource_id)
    incident = next((row for row in event.incidents if row.id == incident_id), None)
    outage = next(
        (
            ResourceOutage.model_validate(row)
            for row in resource.outages
            if row["incident_id"] == incident_id
        ),
        None,
    )
    if incident is None or outage is None or incident.status != IncidentStatus.RESOLVED:
        raise HTTPException(404, detail="Approved resource outage not found.")
    now = datetime.now(UTC)
    if incident.resource_restored_at or now >= outage.ends_at:
        raise HTTPException(409, detail="This outage has already ended.")
    before = ResourceRead.model_validate(resource).model_dump(mode="json")
    incident.resource_restored_at = now
    after = ResourceRead.model_validate(resource)
    audit_change(
        db,
        event,
        manager.id,
        "RESOURCE_RESTORED",
        [{"before": before, "after": after.model_dump(mode="json")}],
        request_id(request),
        incident_id=incident_id,
    )
    db.commit()
    return after


@router.post("", response_model=ResourceRead, status_code=status.HTTP_201_CREATED)
def create_resource(
    event_id: str,
    payload: ResourceCreate,
    db: DBSession,
    manager: ManagerUser,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> ResourceRead:
    event = owned_event(db, event_id, manager.id)
    require_version(event, if_match)
    require_editable(event)
    resource = append_resource(event, payload)
    db.flush()
    after = ResourceRead.model_validate(resource)
    audit_change(
        db,
        event,
        manager.id,
        "RESOURCE_CREATED",
        [{"after": after.model_dump(mode="json")}],
        request_id(request),
    )
    db.commit()
    return after


@router.patch("/{resource_id}", response_model=ResourceRead)
def update_resource(
    event_id: str,
    resource_id: str,
    payload: ResourceCreate,
    db: DBSession,
    manager: ManagerUser,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> ResourceRead:
    event = owned_event(db, event_id, manager.id)
    require_version(event, if_match)
    require_editable(event)
    resource = _resource(event, resource_id)
    if resource.kind != payload.kind:
        raise HTTPException(422, detail="Resource type cannot change")
    before = ResourceRead.model_validate(resource).model_dump(mode="json")
    for field, value in _resource_values(event, payload, resource_id).items():
        setattr(resource, field, value)
    _validate_published(event)
    result = ResourceRead.model_validate(resource)
    after = result.model_dump(mode="json")
    if before != after:
        audit_change(
            db,
            event,
            manager.id,
            "RESOURCE_UPDATED",
            [{"before": before, "after": after}],
            request_id(request),
        )
        db.commit()
    return result


@router.delete("/{resource_id}", status_code=204, response_class=Response)
def delete_resource(
    event_id: str,
    resource_id: str,
    db: DBSession,
    manager: ManagerUser,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> Response:
    event = owned_event(db, event_id, manager.id)
    require_version(event, if_match)
    require_editable(event)
    resource = _resource(event, resource_id)
    if resource_id in rule_room_ids(CrossActivityRules.model_validate(event.planning_rules or {})):
        raise HTTPException(422, detail="Remove the saved scheduling requirements for this room before deleting it.")
    references = [
        activity.id
        for activity in event.activities
        if activity.room_id == resource_id
        or any(row.resource_id == resource_id for row in activity.assignments)
    ]
    if references:
        raise HTTPException(
            422,
            detail={
                "code": "RESOURCE_IN_USE",
                "message": "Reassign the activities before removing this resource.",
                "activity_ids": references,
            },
        )
    before = ResourceRead.model_validate(resource).model_dump(mode="json")
    event.resources.remove(resource)
    audit_change(
        db, event, manager.id, "RESOURCE_DELETED", [{"before": before}], request_id(request)
    )
    db.commit()
    return Response(status_code=204)
