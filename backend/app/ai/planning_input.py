from datetime import time, timedelta
import re
from zoneinfo import ZoneInfo

from app.ai.activity_declarations import activity_key
from app.ai.contracts import PlanningIntent
from app.ai.incident_facts import _utc_times, event_day_for_clock
from app.ai.language import prose
from app.models import Event
from app.schemas import ActivitySchedulingRule, SavedPrecedence, NonOverlap
from app.services.constraints import as_utc
from app.services.planning_rules import normalize_constraints


_CLOCK = r"([01]?\d|2[0-3]):([0-5]\d)(?!\d)"
_EXACT_CLOCK = re.compile(r"(?:\bat\s+exactly\s+|\bexactly\s+at\s+|בדיוק\s+ב[־-]?)" + _CLOCK, re.I)
_REQUIRED_RANGE = re.compile(
    r"\b(?:must|has to|have to)\b[^.?!\n]{0,65}\bfrom\s+" + _CLOCK + r"\s+(?:to|until)\s+" + _CLOCK,
    re.I,
)
_CLOCK_RANGE = re.compile(
    r"(?<![\d:+-])" + _CLOCK + r"\s*(?:[-–—]|to\b|until\b)\s*" + _CLOCK, re.I,
)
_PLACEMENT_REQUEST = re.compile(
    r"\b(?:schedule|place|keep|must|has to|have to)\b|שבץ|שבצי|לשבץ|חייב|מחייב", re.I,
)
_BOTH = re.compile(r"\bboth\s+(?:activities|sessions)\b|שתי\s+הפעילויות", re.I)


def preference_context(context: dict) -> dict:
    """Help the parser ground references. Feasibility belongs to the solver."""
    zone = ZoneInfo(context["event"]["timezone"])

    def clocks(row):
        return {
            field: as_utc(row[field]).astimezone(zone).isoformat() if row[field] else None
            for field in ("starts_at", "ends_at")
        }

    return {
        "event": {**context["event"], **clocks(context["event"])},
        "activities": [
            {
                **{
                    key: row[key]
                    for key in (
                        "id",
                        "code",
                        "title",
                        "duration_minutes",
                        "room_id",
                        "locked",
                        "resource_requirements",
                    )
                },
                **clocks(row),
            }
            for row in context["activities"]
        ],
        "rooms": [
            {key: row[key] for key in ("id", "code", "name")}
            for row in context["resources"]
            if row["kind"] == "ROOM"
        ],
        "saved_preferences": (context.get("planning_rules") or {}).get("preferences", []),
    }


def _lookup(entries, label):
    aliases = {}
    for row in entries:
        for name in (row.id, row.code, getattr(row, label)):
            aliases.setdefault(activity_key(name), set()).add(row.id)
    return {alias: next(iter(ids)) for alias, ids in aliases.items() if len(ids) == 1}


def _retains_resource_requirements(text: str, activities) -> bool:
    """Recognize only requests to carry forward requirements already enforced by the solver."""
    phrase = activity_key(text)
    match = re.fullmatch(
        r"(?:preserve|keep|retain) (?:the |all |existing |original )*([a-z ]+) requirements"
        r"(?: unchanged| intact)?", phrase,
    )
    if match is None:
        match = re.fullmatch(r"(?:שמור|שמרי|לשמור) על דרישות (?:ה)?(.+)", phrase)
    if match is None:
        return False
    categories = {"resource", "staff", "staffing", "equipment", "ציוד", "צוות", "משאבים"}
    for activity in activities:
        for requirement in activity.resource_requirements or []:
            for field in ("role", "capability"):
                label = activity_key(requirement.get(field) or "")
                if label:
                    words = label.split()
                    categories.update((label, words[0], words[-1]))
    subjects = re.split(r"\s+(?:and|ו)\s+|\s+ו(?=[\u0590-\u05ff])", match[1])
    return all(
        subject.strip().removeprefix("the ").removeprefix("ה") in categories
        for subject in subjects
    )


def _explicit_starts(event, text, activities, rooms):
    zone = ZoneInfo(event.timezone)
    placements = {}
    required_ends = {}
    required_rooms = {}
    questions = []
    if not activities or re.search(
        r"\b(?:UTC|GMT)\b|[+-]\d{2}:\d{2}|\b(?:Africa|America|Asia|Atlantic|Australia|Europe|Indian|Pacific)/",
        text,
        re.I,
    ):
        return (
            placements,
            required_ends,
            required_rooms,
            questions,
        )  # The model handles explicitly requested foreign zones.
    titles = "|".join(re.escape(row.title) for row in sorted(activities, key=lambda row: -len(row.title)))
    placement_boundary = rf"\s+(?:and(?:\s+(?:schedule|place))?|ואת|וכן(?:\s+את)?)\s+(?=(?:{titles})(?!\w))"
    named_clauses = []
    for sentence in re.split(r"[;\n]+|(?<=[.!?])\s+", text):
        clauses = re.split(placement_boundary, sentence, flags=re.I)
        shared = list(_CLOCK_RANGE.finditer(clauses[-1]))
        shares_final_range = (
            len(clauses) > 1 and len(shared) == 1
            and re.match(r"\s*(?:schedule|place)\b", sentence, re.I)
            and not re.search(r"\band\s+(?:schedule|place)\b", sentence, re.I)
            and not re.search(r"\b(?:prefer|preferably|if possible|could)\b", sentence, re.I)
            and all(re.search(r"\bin(?:side)?\s+", clause, re.I) and not re.search(_CLOCK, clause)
                    for clause in clauses[:-1])
        )
        named_clauses.extend(
            (clause, sentence, shared if shares_final_range else []) for clause in clauses
        )
    for clause, sentence, shared_range in named_clauses:
        clocks = list(_EXACT_CLOCK.finditer(clause)) or list(_REQUIRED_RANGE.finditer(clause))
        if not clocks and _PLACEMENT_REQUEST.search(sentence):
            clocks = list(_CLOCK_RANGE.finditer(clause)) or shared_range
        if len(clocks) != 1 or re.search(
            r"\b(?:prefer|preferably|if possible|could)\b|אם אפשר|מעדיפ", clause, re.I
        ):
            continue
        normalized = f" {activity_key(clause)} "
        names = [row for row in activities if f" {activity_key(row.title)} " in normalized]
        if not names and _BOTH.search(clause) and len(activities) == 2:
            names = activities
        if not names:
            continue
        day = event_day_for_clock(clause, event, zone) or event_day_for_clock(sentence, event, zone) or event_day_for_clock(text, event, zone)
        clock = time(int(clocks[0][1]), int(clocks[0][2]))
        times = _utc_times(day, clock, zone) if day else set()
        if len(times) != 1:
            questions.append(
                prose("Specify the date and time zone offset for the requested exact start time.",
                      "מה התאריך וההיסט מאזור זמן UTC של שעת ההתחלה המבוקשת?")
            )
            continue
        at = times.pop()
        end = None
        if len(clocks[0].groups()) == 4:
            end_clock = time(int(clocks[0][3]), int(clocks[0][4]))
            end_options = _utc_times(day + timedelta(days=end_clock < clock), end_clock, zone)
            if len(end_options) != 1:
                questions.append(prose("Specify the time zone offset at the required end time.",
                                       "מה ההיסט מאזור זמן UTC של שעת הסיום המבוקשת?"))
                continue
            end = end_options.pop()
        destinations = [
            room.id
            for room in rooms
            if any(
                f" {word} {activity_key(room.name)} " in normalized
                for word in ("in", "inside", "בחדר", "באולם")
            )
        ]
        for row in names:
            placements.setdefault(row.id, set()).add(at)
            if end:
                required_ends.setdefault(row.id, set()).add(end)
            if len(destinations) == 1:
                required_rooms.setdefault(row.id, set()).add(destinations[0])
    return placements, required_ends, required_rooms, questions


def ground_planning_intent(event: Event, intent: PlanningIntent, text: str) -> PlanningIntent:
    activities = [row for row in event.activities if row.status != "CANCELLED"]
    rooms = [row for row in event.resources if row.is_active and row.kind == "ROOM"]
    activity_lookup, room_lookup = _lookup(activities, "title"), _lookup(rooms, "name")
    by_id = {row.id: row for row in activities}

    def lookup(aliases, value):
        return aliases.get(activity_key(value), value) if value else None

    def activity_id(value):
        return lookup(activity_lookup, value)

    placements, required_ends, required_rooms, questions = _explicit_starts(
        event, text, activities, rooms
    )
    rules = []
    for rule in intent.constraints:
        target = activity_id(rule.activity_id)
        current = by_id.get(target)
        preserve = bool(
            rule.preserve
            and (current is None or (current.starts_at and current.ends_at and current.room_id))
        )
        updates = {
            "activity_id": target,
            "room_id": lookup(room_lookup, rule.room_id),
            "preferred_room_id": lookup(room_lookup, rule.preferred_room_id),
            "preserve": preserve,
        }
        if target in placements and rule.fixed_start:
            updates["fixed_start"] = None  # The exact clock in the request is authoritative.
        if target in required_ends and rule.fixed_end:
            updates["fixed_end"] = None
        if target in required_rooms and rule.room_id:
            updates["room_id"] = None
        rules.append(rule.model_copy(update=updates))
    for target, times in placements.items():
        rules.extend(
            ActivitySchedulingRule(activity_id=target, fixed_start=value) for value in sorted(times)
        )
    for target, times in required_ends.items():
        rules.extend(
            ActivitySchedulingRule(activity_id=target, fixed_end=value) for value in sorted(times)
        )
    for target, destinations in required_rooms.items():
        rules.extend(
            ActivitySchedulingRule(activity_id=target, room_id=value)
            for value in sorted(destinations)
        )

    for question in intent.clarification_questions:
        mentions = {
            row.id
            for row in activities
            if f" {activity_key(row.title)} " in f" {activity_key(question)} "
        }
        asks_time = re.search(r"\b(?:start time|what time|when should)\b", question, re.I)
        asks_room = re.search(r"\b(?:which room|what room|where should)\b", question, re.I)
        feasibility = re.search(
            r"\b(?:availability|unavailable|only available|capacity|double.booked|insufficient units)\b",
            question,
            re.I,
        )
        if mentions and (
            (asks_time and mentions <= placements.keys())
            or (asks_room and mentions <= required_rooms.keys())
            or (feasibility and mentions <= placements.keys())
        ):
            continue
        questions.append(question)

    return intent.model_copy(
        update={
            "constraints": normalize_constraints(rules),
            "dependencies": [
                SavedPrecedence(
                    predecessor_id=activity_id(row.predecessor_id),
                    successor_id=activity_id(row.successor_id),
                    minimum_gap_minutes=row.minimum_gap_minutes,
                )
                for row in intent.dependencies
            ],
            "exclusive_activity_ids": [
                activity_id(value) for value in intent.exclusive_activity_ids
            ],
            "non_overlap": [
                NonOverlap(
                    activity_id=activity_id(row.activity_id),
                    other_activity_id=activity_id(row.other_activity_id),
                )
                for row in intent.non_overlap
            ],
            "clarification_questions": list(dict.fromkeys(questions)),
            "unsupported_requirements": [
                item for item in intent.unsupported_requirements
                if not _retains_resource_requirements(item, activities)
            ],
        }
    )
