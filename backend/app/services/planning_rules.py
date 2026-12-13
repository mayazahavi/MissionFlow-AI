from itertools import combinations

from app.models import Event
from app.schemas import ActivitySchedulingRule, CrossActivityRules


def normalize_constraints(rows: list[ActivitySchedulingRule]) -> list[ActivitySchedulingRule]:
    """Remove repeated or weaker bounds while keeping evidence of contradictions."""
    grouped = {}
    for row in rows:
        grouped.setdefault(row.activity_id, []).append(row)
    result = []
    for entries in grouped.values():
        earliest = max((row.earliest_start for row in entries if row.earliest_start), default=None)
        latest = min((row.latest_end for row in entries if row.latest_end), default=None)
        exact_starts = {row.fixed_start for row in entries if row.fixed_start}
        exact_ends = {row.fixed_end for row in entries if row.fixed_end}
        if earliest and exact_starts and min(exact_starts) >= earliest:
            earliest = None
        if latest and exact_ends and max(exact_ends) <= latest:
            latest = None
        seen = set()
        for row in entries:
            values = row.model_dump(exclude={"activity_id"}, exclude_none=True, exclude_defaults=True)
            values = {key: value for key, value in values.items() if (key, value) not in seen
                      and (key != "earliest_start" or value == earliest) and (key != "latest_end" or value == latest)}
            seen.update(values.items())
            if values:
                result.append(ActivitySchedulingRule(activity_id=row.activity_id, **values))
    return result


def rule_ids(rules: CrossActivityRules) -> set[str]:
    return {
        *(row.activity_id for row in rules.constraints),
        *rules.exclusive_activity_ids,
        *(
            value
            for rule in rules.non_overlap
            for value in (rule.activity_id, rule.other_activity_id)
        ),
        *(
            value
            for rule in rules.dependencies
            for value in (rule.predecessor_id, rule.successor_id)
        ),
    }


def rule_room_ids(rules: CrossActivityRules) -> set[str]:
    return {key for row in rules.constraints for key in (row.room_id, row.preferred_room_id) if key}


def map_rules(
    rules: CrossActivityRules, ids: dict[str, str], room_ids: dict[str, str]
) -> CrossActivityRules:
    return CrossActivityRules(
        dependencies=[
            row.model_copy(
                update={
                    "predecessor_id": ids[row.predecessor_id],
                    "successor_id": ids[row.successor_id],
                }
            )
            for row in rules.dependencies
        ],
        non_overlap=[
            row.model_copy(
                update={
                    "activity_id": ids[row.activity_id],
                    "other_activity_id": ids[row.other_activity_id],
                }
            )
            for row in rules.non_overlap
        ],
        exclusive_activity_ids=list(
            dict.fromkeys(ids[key] for key in rules.exclusive_activity_ids)
        ),
        minimum_room_gap_minutes=rules.minimum_room_gap_minutes,
        preferences=rules.preferences,
        constraints=normalize_constraints([row.model_copy(update={
            "activity_id": ids[row.activity_id],
            "room_id": room_ids[row.room_id] if row.room_id else None,
            "preferred_room_id": room_ids[row.preferred_room_id] if row.preferred_room_id else None,
        }) for row in rules.constraints]),
    )


def anchor_rules(event: Event, rules: CrossActivityRules) -> CrossActivityRules:
    """Save fixed sessions as explicit clock times and a room for future plans."""
    activities = {activity.id: activity for activity in event.activities}
    anchored = []
    for row in rules.constraints:
        if row.preserve:
            activity = activities[row.activity_id]
            row = row.model_copy(update={
                "fixed_start": activity.starts_at, "fixed_end": activity.ends_at,
                "room_id": activity.room_id, "preserve": False,
            })
        anchored.append(row)
    return CrossActivityRules.model_validate({**rules.model_dump(include=set(CrossActivityRules.model_fields)),
                                              "constraints": anchored})


def non_overlapping_pairs(rules: CrossActivityRules, activity_ids) -> set[tuple[str, str]]:
    exclusive = set(rules.exclusive_activity_ids)
    pairs = {tuple(sorted((row.activity_id, row.other_activity_id))) for row in rules.non_overlap}
    pairs.update(
        (left, right)
        for left, right in combinations(sorted(activity_ids), 2)
        if left in exclusive or right in exclusive
    )
    return {pair for pair in pairs if pair[0] in activity_ids and pair[1] in activity_ids}


def merge_rules(base: CrossActivityRules, new: CrossActivityRules) -> CrossActivityRules:
    edges = {}
    for row in [*base.dependencies, *new.dependencies]:
        key = (row.predecessor_id, row.successor_id)
        if key not in edges or row.minimum_gap_minutes > edges[key].minimum_gap_minutes:
            edges[key] = row
    pairs = {
        tuple(sorted((row.activity_id, row.other_activity_id))): row
        for row in [*base.non_overlap, *new.non_overlap]
    }
    return CrossActivityRules(
        dependencies=list(edges.values()),
        non_overlap=list(pairs.values()),
        exclusive_activity_ids=list(
            dict.fromkeys([*base.exclusive_activity_ids, *new.exclusive_activity_ids])
        ),
        minimum_room_gap_minutes=max(base.minimum_room_gap_minutes, new.minimum_room_gap_minutes),
        preferences=list(dict.fromkeys([*base.preferences, *new.preferences]))[:25],
        constraints=normalize_constraints([*base.constraints, *new.constraints]),
    )
