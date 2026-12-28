from __future__ import annotations

from collections import Counter
from datetime import datetime
from zoneinfo import ZoneInfo

from app.models import Event, IncidentStatus
from app.schemas import EventRead
from app.services.constraints import ConstraintService
from app.services.events import event_read


def _summary(event: EventRead) -> dict:
    zone = ZoneInfo(event.timezone)
    return {
        "name": event.name,
        "status": event.status.value.title(),
        "timezone": event.timezone,
        "starts": event.starts_at.astimezone(zone).strftime("%Y-%m-%d %H:%M"),
        "ends": event.ends_at.astimezone(zone).strftime("%Y-%m-%d %H:%M"),
    }


def portfolio_context(events: list[EventRead]) -> dict:
    return {
        "total_events": len(events),
        "counts_by_status": dict(Counter(item.status.value.title() for item in events)),
        "events_latest_start_first": [_summary(item) for item in events[:24]],
    }


def event_context(event: Event, constraints: ConstraintService) -> dict:
    # Use the same active activities, outage cutoffs and checks as the scheduler.
    plan = constraints.snapshot(event)
    validation = constraints.validate_snapshot(plan)
    zone = ZoneInfo(event.timezone)

    def local(value: datetime | None) -> str | None:
        return value.astimezone(zone).strftime("%Y-%m-%d %H:%M") if value else None

    def resource_name(key: str | None) -> str | None:
        return plan.resources[key].name if key in plan.resources else None

    activities = list(plan.activities.values())
    scheduled = sum(bool(row.starts_at and row.ends_at and row.room_id) for row in activities)
    incidents = [
        item
        for item in event.incidents
        if item.status not in {IncidentStatus.CANCELLED, IncidentStatus.RESOLVED}
    ]
    resources = list(plan.resources.values())
    return {
        **_summary(event_read(event)),
        "venues": [venue.name for venue in event.venues[:3]],
        "expected_attendance": event.expected_attendance,
        "active_activities": len(activities),
        "scheduled": scheduled,
        "unscheduled": len(activities) - scheduled,
        "activities": [
            {
                "title": row.title,
                "starts": local(row.starts_at),
                "ends": local(row.ends_at),
                "room": resource_name(row.room_id),
                "locked": row.locked,
                "assigned": [resource_name(a.resource_id) for a in row.assignments[:4]],
            }
            for row in activities[:24]
        ],
        "schedule_feasible": validation.feasible,
        "check_count": len(validation.violations),
        "issues": [item.message[:240] for item in validation.violations[:8]],
        "active_resources": dict(Counter(row.kind.value.title() for row in resources)),
        "resources": [
            {
                "name": row.name,
                "kind": row.kind.value.title(),
                "capacity": row.capacity,
                "quantity": row.quantity,
                "restricted_hours": bool(row.availability),
            }
            for row in resources[:20]
        ],
        "approved_outage_count": len(plan.closures),
        "approved_outages": [
            {
                "resource": resource_name(row.resource_id),
                "from": local(row.starts_at),
                "until": local(row.ends_at),
                "unavailable_units": row.unavailable_quantity,
            }
            for row in plan.closures[:10]
        ],
        "open_incident_count": len(incidents),
        "open_incidents": [
            {
                "status": row.status.value.replace("_", " ").title(),
                "activity": plan.activities[row.activity_id].title
                if row.activity_id in plan.activities
                else None,
            }
            for row in incidents[:10]
        ],
    }
