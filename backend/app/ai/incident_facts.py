from __future__ import annotations

import re
from collections.abc import Iterator
from datetime import UTC, date, datetime, time, timedelta
from unicodedata import normalize
from zoneinfo import ZoneInfo

from app.ai.contracts import (
    IncidentExtraction,
    IncidentFacts,
    ReportedUnavailability,
    ScenarioExtraction,
    ScenarioHypothesis,
    Unavailability,
)
from app.models import Event
from app.services.constraints import as_utc

_DAY = timedelta(days=1)
_REPORTED_TIME = re.compile(
    r"(?:(\d{4}-\d{2}-\d{2})[T ])?(\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?)"
)


def _parse_reported_time(value: str | None) -> tuple[date | None, time]:
    match = _REPORTED_TIME.fullmatch(value or "")
    if not match:
        raise ValueError("Missing or unsupported reported time")
    day, clock = match.groups()
    return date.fromisoformat(day) if day else None, time.fromisoformat(clock)


def _utc_times(day: date, clock: time, zone: ZoneInfo) -> set[datetime]:
    local = datetime.combine(day, clock)
    if local.tzinfo is not None:
        return {local.astimezone(UTC)}
    instants = {local.replace(tzinfo=zone, fold=fold).astimezone(UTC) for fold in (0, 1)}
    return {value for value in instants if value.astimezone(zone).replace(tzinfo=None) == local}


def _dates_for_window(
    start_day: date | None,
    end_day: date | None,
    overnight: bool,
    event_start: datetime,
    event_end: datetime,
    zone: ZoneInfo,
) -> Iterator[tuple[date, date]]:
    step = _DAY if overnight else timedelta(0)
    if start_day is not None:
        yield start_day, end_day if end_day is not None else start_day + step
    elif end_day is not None:
        yield end_day - step, end_day
    else:
        first = event_start.astimezone(zone).date() - step
        last = (event_end - timedelta(microseconds=1)).astimezone(zone).date()
        for distance in range((last - first).days + 1):
            day = first + timedelta(days=distance)
            yield day, day + step


def resolve_outage_window(
    event: Event, starts_at: str | None, ends_at: str | None
) -> tuple[tuple[datetime, datetime] | None, str | None]:
    """Return one grounded UTC window or a clarification question."""
    if not starts_at or not ends_at:
        return None, "What are the start and end times of the outage?"
    try:
        start_day, start_clock = _parse_reported_time(starts_at)
        end_day, end_clock = _parse_reported_time(ends_at)
    except ValueError:
        return None, "What are the outage start and end times? Include the dates if known."

    zone = ZoneInfo(event.timezone)
    event_start, event_end = as_utc(event.starts_at), as_utc(event.ends_at)
    overnight = end_clock.replace(tzinfo=None) < start_clock.replace(tzinfo=None)
    matches = set()
    ordered = False
    try:
        for day, until in _dates_for_window(
            start_day, end_day, overnight, event_start, event_end, zone
        ):
            starts, ends = _utc_times(day, start_clock, zone), _utc_times(until, end_clock, zone)
            if len(starts) != 1 or len(ends) != 1:
                return (
                    None,
                    "The outage time is ambiguous or unavailable during a clock change. Please specify the date and UTC offset.",
                )
            start, end = starts.pop(), ends.pop()
            if start < end:
                ordered = True
                if start < event_end and end > event_start:
                    matches.add((start, end))
                    if len(matches) > 1:
                        return None, "On which date does the outage start?"
    except (OverflowError, ValueError):
        return None, "What are the calendar dates of the outage?"
    if matches:
        return matches.pop(), None
    if not ordered:
        return None, "When does the outage end after it begins?"
    return None, "Which date and time within the event operating window is affected?"


def _key(value: str) -> str:
    return " ".join(normalize("NFKC", value).casefold().split())


def _resolve_id(reference: str | None, entries: list[dict]) -> str | None:
    if not reference:
        return None
    if any(reference == entry["id"] for entry in entries):
        return reference
    matches = {
        entry["id"]
        for entry in entries
        if any(
            entry.get(field) and _key(entry[field]) == _key(reference)
            for field in ("title", "name", "code")
        )
    }
    return next(iter(matches)) if len(matches) == 1 else None


def _equipment_facts(reported: ReportedUnavailability, kind: str, questions: list[str]):
    if kind != "EQUIPMENT":
        return None, []
    quantity, numbers = reported.unavailable_quantity, reported.unit_numbers
    if numbers and (len(set(numbers)) != len(numbers) or quantity not in (None, len(numbers))):
        questions.append("Confirm the count and the distinct equipment unit numbers that are affected.")
        return quantity, []
    return quantity or (len(numbers) if numbers else None), numbers


def ground_incident(event: Event, extraction: IncidentExtraction, context: dict,
                    previous: ReportedUnavailability | None = None) -> IncidentFacts:
    activities = context["activities"]
    activity_id = _resolve_id(extraction.activity_id, activities)
    questions = list(extraction.clarification_questions)
    if extraction.activity_id and not activity_id:
        questions.append("Which activity in this event is affected?")

    preserved = [
        _resolve_id(reference, activities) for reference in extraction.preserve_activity_ids
    ]
    if None in preserved:
        questions.append("Which existing activities should stay fixed?")

    outage = None
    partial = extraction.unavailability
    if extraction.type.endswith("_UNAVAILABLE") and (extraction.unavailability or previous):
        reported = extraction.unavailability or previous
        kind = extraction.type.removesuffix("_UNAVAILABLE")
        resource_id = _resolve_id(
            reported.resource_id, [row for row in context["resources"] if row["kind"] == kind]
        )
        if previous and (not reported.resource_id or resource_id == previous.resource_id):
            resource_id = resource_id or previous.resource_id
            reported = reported.model_copy(update={
                "starts_at": reported.starts_at or previous.starts_at,
                "ends_at": reported.ends_at or previous.ends_at,
                "unavailable_quantity": reported.unavailable_quantity or (
                    None if reported.unit_numbers else previous.unavailable_quantity
                ),
                "unit_numbers": reported.unit_numbers or (
                    previous.unit_numbers if reported.unavailable_quantity is None else []
                ),
            })
        partial = reported.model_copy(update={"resource_id": resource_id})
        window, question = resolve_outage_window(event, partial.starts_at, partial.ends_at)
        if not resource_id:
            questions.append(f"Which existing {kind.lower()} resource is unavailable?")
        if question:
            questions.append(question)
        if resource_id and window:
            quantity, numbers = _equipment_facts(partial, kind, questions)
            outage = Unavailability(resource_id=resource_id, starts_at=window[0], ends_at=window[1],
                                    unavailable_quantity=quantity, unit_numbers=numbers)

    from app.services.planning_rules import map_rules, rule_ids, rule_room_ids

    rules = extraction.planning_rules
    activity_ids = {ref: _resolve_id(ref, activities) for ref in rule_ids(rules)}
    rooms = [row for row in context["resources"] if row["kind"] == "ROOM"]
    room_ids = {ref: _resolve_id(ref, rooms) for ref in rule_room_ids(rules)}
    if None in activity_ids.values() or None in room_ids.values():
        questions.append("Which existing activities and rooms do the scheduling requirements refer to?")
    else:
        rules = map_rules(rules, activity_ids, room_ids)

    return canonical_incident_locks(event, IncidentFacts(
        type=extraction.type,
        activity_id=activity_id,
        delay_minutes=extraction.delay_minutes if extraction.type == "SPEAKER_DELAY" else None,
        unavailability=outage,
        reported_unavailability=partial,
        preserve_activity_ids=list(dict.fromkeys(key for key in preserved if key is not None)),
        planning_rules=rules,
        unsupported_requirements=extraction.unsupported_requirements,
        clarification_questions=list(dict.fromkeys(questions))[:10],
    ))


def canonical_incident_locks(event: Event, facts: IncidentFacts) -> IncidentFacts:
    # A reviewed checkbox represents the entire incident-specific preservation rule.
    protected = dict.fromkeys(facts.preserve_activity_ids)
    protected.update(dict.fromkeys(row.activity_id for row in facts.planning_rules.constraints if row.preserve))
    current = {row.id: row for row in getattr(event, "activities", ())}
    rules = []
    for rule in facts.planning_rules.constraints:
        if rule.activity_id in protected:
            activity = current.get(rule.activity_id)
            fields = {"preserve": False}
            if activity is not None:
                for name, value in (("fixed_start", activity.starts_at), ("fixed_end", activity.ends_at)):
                    if value and getattr(rule, name) == as_utc(value):
                        fields[name] = None
                if rule.room_id == activity.room_id:
                    fields["room_id"] = None
            rule = rule.model_copy(update=fields)
        if any(getattr(rule, field) for field in type(rule).model_fields if field != "activity_id"):
            rules.append(rule)
    return facts.model_copy(update={
        "preserve_activity_ids": list(protected),
        "planning_rules": facts.planning_rules.model_copy(update={"constraints": rules}),
    })


def ground_scenario(
    event: Event, extraction: ScenarioExtraction, context: dict
) -> ScenarioHypothesis:
    windows = []
    questions = list(extraction.clarification_questions)
    for outage in extraction.unavailability:
        resource_id = _resolve_id(outage.resource_id, context["resources"])
        window, question = resolve_outage_window(event, outage.starts_at, outage.ends_at)
        if not resource_id:
            questions.append("Which existing resource is unavailable in this scenario?")
        if question:
            questions.append(question)
        if resource_id and window:
            row = next(row for row in context["resources"] if row["id"] == resource_id)
            quantity, numbers = _equipment_facts(outage, row["kind"], questions)
            if row["kind"] == "EQUIPMENT" and row.get("quantity", 1) > 1 and quantity is None:
                questions.append(f"How many units of {row['name']} are unavailable?")
                continue
            windows.append(
                Unavailability(resource_id=resource_id, starts_at=window[0], ends_at=window[1],
                               unavailable_quantity=quantity, unit_numbers=numbers)
            )
    return ScenarioHypothesis(
        changes=extraction.changes,
        unavailability=windows,
        clarification_questions=list(dict.fromkeys(questions))[:10],
        planning_rules=extraction.planning_rules,
    )
