from zoneinfo import ZoneInfo

from app.services.constraints import as_utc


def human_diff(event, diff):
    names = {row.id: row.name for row in event.resources}
    zone = ZoneInfo(event.timezone)

    def value(field, item):
        if item is None:
            return "Unassigned"
        if field in {"starts_at", "ends_at"}:
            return as_utc(item).astimezone(zone).strftime("%d %b %Y %H:%M")
        if field == "room_id":
            return names.get(item, "Previously assigned room")
        if field == "assignments":
            return [
                f"{names.get(row['resource_id'], 'Resource')} ({row['units']} {'unit' if row['units'] == 1 else 'units'})"
                for row in item
            ]
        return [names.get(key, "Resource") for key in item]

    labels = {
        "starts_at": "Start time",
        "ends_at": "End time",
        "room_id": "Room",
        "assignments": "Staff and equipment",
        "assignment_resource_ids": "Resources",
    }
    return [
        {
            "activity": row["activity_title"],
            "changes": [
                {
                    "change": labels[key],
                    "before": value(key, change["before"]),
                    "after": value(key, change["after"]),
                }
                for key, change in row["fields"].items()
                if key in labels
            ],
        }
        for row in diff
        if "fields" in row
    ]


def plan_title(event, diff, affected_activity_id=None):
    if not diff:
        return "Record the outage without moving sessions"
    names = {row.id: row.name for row in event.resources}
    row = next((item for item in diff if item["activity_id"] == affected_activity_id), diff[0])
    title, fields = row["activity_title"], row["fields"]
    more = f" and {len(diff) - 1} more" if len(diff) > 1 else ""
    if room := fields.get("room_id"):
        destination = names.get(room["after"], "another room")
        return f"{'Move' if room['before'] else 'Schedule'} {title} in {destination}{more}"
    if start := fields.get("starts_at"):
        clock = as_utc(start["after"]).astimezone(ZoneInfo(event.timezone)).strftime("%H:%M")
        return f"{'Reschedule' if start['before'] else 'Schedule'} {title} at {clock}{more}"
    return f"Reassign resources for {title}{more}"


def alternative_tradeoffs(impact, recommended):
    labels = {
        "changed_activities": "activities changed", "total_delay_minutes": "minutes of delay",
        "total_advance_minutes": "minutes moved earlier", "absolute_shift_minutes": "minutes of total schedule shift",
        "room_moves": "room changes", "staff_reassignments": "staff assignment changes",
        "equipment_reassignments": "equipment assignment changes",
    }
    return [
        f"{abs(value):g} {'fewer' if value < 0 else 'more'} {label} than the recommended plan."
        for key, label in labels.items() if (value := impact[key] - recommended[key])
    ]


def describe_rules(event, rules):
    names = {row.id: row.title for row in event.activities}
    rooms = {row.id: row.name for row in event.resources}
    zone = ZoneInfo(event.timezone)

    def clock(value):
        return as_utc(value).astimezone(zone).strftime("%d %b %Y %H:%M")

    def describe_activity(rule):
        title = names.get(rule.activity_id, "This activity")
        if rule.room_id:
            yield f"{title} must use {rooms.get(rule.room_id, 'its required room')}."
        for value, action in (
            (rule.earliest_start, "start at or after"), (rule.latest_end, "finish by"),
            (rule.fixed_start, "start at"), (rule.fixed_end, "finish at"),
        ):
            if value:
                yield f"{title} must {action} {clock(value)}."
        if rule.preserve:
            yield f"Keep {title} at its current time and room."
    return [
        *(
            [
                f"Allow at least {rules.minimum_room_gap_minutes} minutes between bookings in each room."
            ]
            if rules.minimum_room_gap_minutes
            else []
        ),
        *(
            f"{names[row.predecessor_id]} must finish before {names[row.successor_id]} starts"
            + (
                f", with a gap of at least {row.minimum_gap_minutes} minutes."
                if row.minimum_gap_minutes
                else "."
            )
            for row in rules.dependencies
            if row.predecessor_id in names and row.successor_id in names
        ),
        *(
            f"{names[key]} must run without any other session at the same time."
            for key in rules.exclusive_activity_ids
            if key in names
        ),
        *(
            f"{names[row.activity_id]} and {names[row.other_activity_id]} must run separately."
            for row in rules.non_overlap
            if row.activity_id in names and row.other_activity_id in names
        ),
        *(line for rule in rules.constraints for line in describe_activity(rule)),
    ]
