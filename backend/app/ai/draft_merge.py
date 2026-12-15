import re
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.ai.contracts import DraftAvailability, DraftContent
from app.ai.incident_facts import _utc_times, resolve_outage_window
from app.ai.language import prose
from app.models import ResourceKind
from app.schemas import ResourceRequirement
from app.services.planning_rules import map_rules, merge_rules, rule_ids, rule_room_ids


def _tokens(label):
    return set(re.findall(r"[^\W\d_]+|\d+", label.casefold()))


def _key(value):
    return " ".join(value.casefold().split())


_CLOCK = r"(?:[01]\d|2[0-3]):[0-5]\d"
_STATED_WINDOW = re.compile(
    rf"(?:\bavailable\b\s*(?:only\s+)?from\s+|זמי(?:ן|נה|נים|נות)\s*(?:רק\s+)?מ[־–-]?\s*)"
    rf"({_CLOCK})\s*(?:to|until|עד|[־–-])\s*({_CLOCK})",
    re.IGNORECASE,
)
_NAMED_ZONE = re.compile(r"(?<![\w/])(?:[A-Za-z_+-]+(?:/[A-Za-z0-9_+-]+)+|UTC|GMT)(?![\w/+-])")


def ground_draft_timezone(draft: DraftContent, previous: DraftContent | None, narrative: str) -> None:
    """Only the brief or a saved user choice can confirm a time zone."""
    explicit = set()
    for match in _NAMED_ZONE.finditer(narrative):
        try:
            explicit.add(ZoneInfo(match[0]).key)
        except ZoneInfoNotFoundError:
            continue
    draft.timezone = (previous.timezone if previous else None) or (next(iter(explicit)) if len(explicit) == 1 else None)
    if draft.timezone or not draft.venue or len(explicit) > 1:
        draft.timezone_suggestion = None
    if draft.timezone:
        for field in ("starts_at", "ends_at"):
            if getattr(draft, f"local_{field}"):
                setattr(draft, field, None)
    if not draft.timezone:
        for field in ("starts_at", "ends_at"):
            value = getattr(draft, field)
            local = f"local_{field}"
            if value and getattr(draft, local) is None:
                setattr(draft, local, value.replace(tzinfo=None))
            setattr(draft, field, None)
        if not re.search(r"[+-]\d{2}:\d{2}|\b(?:UTC|GMT)\b", narrative):
            for resource in draft.resource_placeholders:
                for window in resource.availability:
                    for edge in ("start", "end"):
                        value = getattr(window, edge)
                        if value and len(value) > 16:
                            setattr(window, edge, re.sub(r"(?:Z|[+-]\d{2}:\d{2})$", "", value))


def _ground_named_availability(draft, narrative):
    """Keep an explicit single-resource window when extraction leaves it empty."""
    for clause in re.split(r"[\r\n;]+|(?<=[.!?])\s+", narrative):
        match = _STATED_WINDOW.search(clause)
        if not match or re.search(r"\bnot\s+available\b|לא\s+זמי", clause, re.I):
            continue
        label_text = _key(clause[:match.start()])
        candidates = [row for row in draft.resource_placeholders if re.search(rf"(?<!\w){re.escape(_key(row.name))}(?!\w)", label_text)]
        if len(candidates) == 1 and not candidates[0].availability:
            candidates[0].availability = [DraftAvailability(start=match[1], end=match[2])]


def _merge_entities(previous, proposed, name, fields, accumulating=()):
    entities = {}
    for row in previous:
        key = row.draft_id or uuid4().hex
        entities[key] = row.model_copy(update={"draft_id": key})
    references = {key: key for key in entities}
    questions = []
    for row in proposed:
        label = getattr(row, name)
        key = references.get(row.draft_id)
        kind = getattr(row, "kind", None)
        eligible = {
            key: value for key, value in entities.items() if getattr(value, "kind", None) == kind
        }
        if key not in eligible:
            tokens = _tokens(label)
            matches = [
                key for key, value in eligible.items() if tokens == _tokens(getattr(value, name))
            ]
            if not matches:
                for candidate, value in eligible.items():
                    existing = _tokens(getattr(value, name))
                    if (tokens <= existing or existing <= tokens) and {
                        part for part in tokens if part.isdigit()
                    } == {part for part in existing if part.isdigit()}:
                        matches.append(candidate)
            if len(matches) > 1:
                questions.append(
                    prose(f"Which existing entry does {label} refer to, or is it a new entry?",
                          f"לאיזו רשומה קיימת מתייחס השם {label}, או שזו רשומה חדשה?")
                )
                continue
            key = matches[0] if matches else uuid4().hex
        existing = entities.get(key)
        updates = {"draft_id": key}
        if existing:
            updates.update(
                {
                    field: getattr(existing, field)
                    if getattr(existing, field) not in (None, [])
                    else getattr(row, field)
                    for field in fields
                }
            )
            for field in accumulating:
                updates[field] = [*getattr(existing, field), *getattr(row, field)]
        entities[key] = (existing or row).model_copy(update=updates)
        if row.draft_id:
            references[row.draft_id] = key
        references[label] = key
    return list(entities.values()), references, questions


def _absolute_window(window):
    if not window.start or not window.end:
        return None
    try:
        start, end = (datetime.fromisoformat(value.replace("Z", "+00:00")) for value in (window.start, window.end))
    except ValueError:
        return None
    if start.tzinfo is not None and end.tzinfo is not None and start < end:
        return start.astimezone(UTC), end.astimezone(UTC)
    return None


def _normalize_availability(draft):
    draft.availability_questions = {}
    event = SimpleNamespace(timezone=draft.timezone, starts_at=draft.starts_at, ends_at=draft.ends_at)
    for resource in draft.resource_placeholders:
        normalized = {}
        for row in resource.availability:
            reported_start = row.local_start or row.start
            reported_end = row.local_end or row.end
            original = DraftAvailability(start=reported_start, end=reported_end)
            dates = _absolute_window(original)
            preserve_wall_clock = dates is None
            if dates is None and event.timezone and event.starts_at and event.ends_at:
                dates, _ = resolve_outage_window(event, reported_start, reported_end)
            if dates:
                start, end = dates
                normalized[dates] = DraftAvailability(
                    start=start.isoformat(), end=end.isoformat(),
                    local_start=reported_start if preserve_wall_clock else None,
                    local_end=reported_end if preserve_wall_clock else None,
                )
            else:
                normalized[reported_start, reported_end] = original
        resource.availability = list(normalized.values())[:50]
        if any(_absolute_window(row) is None for row in resource.availability):
            draft.availability_questions[resource.draft_id] = (
                f"מתי {resource.name} זמין? בדקו את התאריך ואת שעת ההתחלה והסיום בשדות הזמינות."
                if draft.response_preference.language == "he"
                else f"When is {resource.name} available? Review the date, start and end times in its availability fields."
            )


def _normalize_requirements(draft):
    rooms = {_key(label) for row in draft.resource_placeholders if row.kind == ResourceKind.ROOM for label in row.capabilities}
    roles = {_key(role): role for row in draft.resource_placeholders if row.kind == ResourceKind.STAFF for role in row.roles}
    skills = {_key(skill): skill for row in draft.resource_placeholders if row.kind == ResourceKind.STAFF for skill in row.capabilities}
    equipment = {_key(label): label for row in draft.resource_placeholders if row.kind == ResourceKind.EQUIPMENT for label in row.capabilities}
    for activity in draft.activities:
        requirements = []
        for requirement in activity.resource_requirements:
            capability = _key(requirement.capability)
            if requirement.kind == ResourceKind.STAFF and not requirement.role and capability in roles and capability not in skills:
                requirement = requirement.model_copy(update={"role": roles[capability], "capability": ""})
            requirements.append(requirement)
        room_features = []
        for label in activity.requirements:
            key = _key(label)
            if key in roles and key not in rooms:
                requirements.append(ResourceRequirement(kind=ResourceKind.STAFF, role=roles[key]))
            elif key in skills and key not in rooms and key not in equipment:
                requirements.append(ResourceRequirement(kind=ResourceKind.STAFF, capability=skills[key]))
            elif key in equipment and key not in rooms:
                requirements.append(ResourceRequirement(kind=ResourceKind.EQUIPMENT, capability=equipment[key]))
            else:
                room_features.append(label)
        unique = {}
        for requirement in requirements:
            key = (requirement.kind, _key(requirement.role), _key(requirement.capability))
            if key not in unique or unique[key].units < requirement.units:
                unique[key] = requirement
        activity.requirements = list(dict.fromkeys(room_features))
        activity.resource_requirements = list(unique.values())[:25]


def refresh_draft_checks(draft: DraftContent) -> DraftContent:
    prior_questions = draft.clarification_questions
    questions = [question for question in prior_questions if question.startswith(("Which existing entry does ", "לאיזו רשומה קיימת"))]
    hebrew = draft.response_preference.language == "he"
    for room in draft.resource_placeholders:
        if room.kind != "ROOM" or room.capacity is not None:
            continue
        question = next((value for value in prior_questions
                         if room.name.casefold() in value.casefold()
                         and re.search(r"capacity|seats?|קיבולת|מקומות|מושבים", value, re.I)
                         and bool(re.search(r"[א-ת]", value.replace(room.name, ""))) == hebrew), None)
        questions.append(question or (f"מה הקיבולת של {room.name}?" if hebrew else f"What is the capacity of {room.name}?"))
    draft.clarification_questions = list(dict.fromkeys(questions))[:10]
    if draft.timezone:
        draft.timezone_suggestion = None
        zone = ZoneInfo(draft.timezone)
        for field in ("starts_at", "ends_at"):
            local = getattr(draft, f"local_{field}")
            if local and getattr(draft, field) is None:
                choices = _utc_times(local.date(), local.time(), zone)
                if len(choices) == 1:
                    setattr(draft, field, choices.pop())
    draft.missing_fields = [
        label for field, label in {
            "name": "Event name", "starts_at": "Event start", "ends_at": "Event end", "timezone": "Event time zone",
        }.items() if not getattr(draft, field) and not (field in {"starts_at", "ends_at"} and not draft.timezone and getattr(draft, f"local_{field}"))
    ]
    _normalize_availability(draft)
    return draft


def merge_draft(
    extracted: DraftContent, draft: DraftContent | None, saved: DraftContent | None, narrative: str = "",
) -> DraftContent:
    previous = draft or DraftContent()
    fields = (
        "name",
        "description",
        "venue",
        "timezone",
        "starts_at",
        "ends_at",
        "local_starts_at",
        "local_ends_at",
        "expected_attendance",
    )
    for field in fields:
        value = getattr(previous, field)
        if value is None or value == "":
            continue
        if field == "venue" and getattr(extracted, field) and saved and value == saved.venue:
            continue
        setattr(extracted, field, value)
    if not extracted.timezone and not extracted.timezone_suggestion and extracted.venue == previous.venue:
        extracted.timezone_suggestion = previous.timezone_suggestion
    extracted.activities, ids, questions = _merge_entities(
        previous.activities,
        extracted.activities,
        "title",
        ("duration_minutes", "attendance", "requirements"),
        accumulating=("resource_requirements",),
    )
    suggestions = [
        row.model_copy(update={"confirmed": False}) for row in extracted.resource_placeholders
    ]
    extracted.resource_placeholders, resource_ids, resource_questions = _merge_entities(
        previous.resource_placeholders,
        suggestions,
        "name",
        ("capacity", "quantity", "capabilities", "roles"),
        accumulating=("availability",),
    )
    rules = extracted.planning_rules
    ids.update({row.draft_id: row.draft_id for row in extracted.activities})
    room_ids = {key: value for key, value in resource_ids.items() if value in {
        row.draft_id for row in extracted.resource_placeholders if row.kind == ResourceKind.ROOM
    }}
    missing_references = (rule_ids(rules) - ids.keys()) or (rule_room_ids(rules) - room_ids.keys())
    if missing_references:
        extracted.unresolved_requirements.append(
            "Identify the existing activities and rooms in the scheduling requirements."
        )
    else:
        rules = merge_rules(previous.planning_rules, map_rules(rules, ids, room_ids))
    extracted.planning_rules = previous.planning_rules if missing_references else rules
    _normalize_requirements(extracted)
    _ground_named_availability(extracted, narrative)
    # Placement is delegated to the planner. Missing event fields, unresolved
    # requirements and resource windows each have their own editable review.
    extracted.clarification_questions = list(
        dict.fromkeys(
            [
                *questions,
                *resource_questions,
                *extracted.clarification_questions,
            ]
        )
    )[:10]
    extracted.unresolved_requirements = list(dict.fromkeys(extracted.unresolved_requirements))[:10]
    return refresh_draft_checks(extracted)
