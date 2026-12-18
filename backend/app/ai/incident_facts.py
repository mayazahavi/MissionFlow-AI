from __future__ import annotations

import re
from calendar import month_name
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
from app.ai.language import prose
from app.models import Event
from app.services.constraints import as_utc
from app.schemas import ActivitySchedulingRule, SavedPrecedence

_DAY = timedelta(days=1)
_MONTHS = {name.casefold(): index for index, name in enumerate(month_name) if name}
_MONTHS.update(dict(zip(
    "ינואר פברואר מרץ אפריל מאי יוני יולי אוגוסט ספטמבר אוקטובר נובמבר דצמבר".split(),
    range(1, 13), strict=True,
)))
_MONTH_NAMES = "|".join(_MONTHS)
_NAMED_DATE = re.compile(
    rf"\b(?:(?P<month_first>{_MONTH_NAMES})\s+(?P<day_last>\d{{1,2}}),?|"
    rf"(?P<day_first>\d{{1,2}})\s+(?:ב)?(?P<month_last>{_MONTH_NAMES}))\s+(?P<year>\d{{4}})\b",
    re.I,
)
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


def event_day_for_clock(text: str, event: Event, zone: ZoneInfo) -> date | None:
    """Resolve an explicitly named day or an unambiguous single-day event."""
    try:
        days = {date.fromisoformat(value) for value in re.findall(r"\b\d{4}-\d{2}-\d{2}\b", text)}
        for match in _NAMED_DATE.finditer(text):
            month = match["month_first"] or match["month_last"]
            day = match["day_first"] or match["day_last"]
            days.add(date(int(match["year"]), _MONTHS[month.casefold()], int(day)))
    except ValueError:
        return None
    if days:
        return next(iter(days)) if len(days) == 1 else None
    start = as_utc(event.starts_at).astimezone(zone).date()
    end = (as_utc(event.ends_at) - timedelta(microseconds=1)).astimezone(zone).date()
    return start if start == end else None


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
    event: Event, starts_at: str | None, ends_at: str | None, *, infer_overnight: bool = True
) -> tuple[tuple[datetime, datetime] | None, str | None]:
    """Return one grounded UTC window or a clarification question."""
    if not starts_at or not ends_at:
        return None, prose("What are the start and end times of the outage?", "מתי מתחיל חוסר הזמינות ומתי הוא מסתיים?")
    try:
        start_day, start_clock = _parse_reported_time(starts_at)
        end_day, end_clock = _parse_reported_time(ends_at)
    except ValueError:
        return None, prose("What are the outage start and end times? Include the dates if known.",
                           "מתי מתחיל חוסר הזמינות ומתי הוא מסתיים? נא לציין תאריכים אם הם ידועים.")

    zone = ZoneInfo(event.timezone)
    event_start, event_end = as_utc(event.starts_at), as_utc(event.ends_at)
    overnight = end_clock.replace(tzinfo=None) < start_clock.replace(tzinfo=None)
    if overnight and not infer_overnight and (not start_day or not end_day):
        return None, prose("The outage end appears to be before its start. Specify both dates if it crosses midnight.",
                           "שעת הסיום קודמת לשעת ההתחלה. אם חוסר הזמינות נמשך מעבר לחצות, נא לציין את שני התאריכים.")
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
                    prose("The outage time is ambiguous or unavailable during a clock change. Please specify the date and UTC offset.",
                          "שעת חוסר הזמינות אינה חד-משמעית עקב החלפת השעון. נא לציין תאריך והיסט מ-UTC."),
                )
            start, end = starts.pop(), ends.pop()
            if start < end:
                ordered = True
                if start < event_end and end > event_start:
                    matches.add((start, end))
                    if len(matches) > 1:
                        return None, prose("On which date does the outage start?", "באיזה תאריך מתחיל חוסר הזמינות?")
    except (OverflowError, ValueError):
        return None, prose("What are the calendar dates of the outage?", "מהם תאריכי חוסר הזמינות?")
    if matches:
        return matches.pop(), None
    if not ordered:
        return None, prose("When does the outage end after it begins?", "מתי מסתיים חוסר הזמינות לאחר שעת ההתחלה?")
    return None, prose("Which date and time within the event operating window is affected?",
                       "באיזה תאריך ובאילו שעות מתקיים חוסר הזמינות במהלך האירוע?")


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


def _explicit_activity_gaps(clauses: list[str], activities: list[dict], questions: list[str]) -> list[SavedPrecedence]:
    gaps = {}
    for clause in clauses:
        if re.search(r"\b(?:if possible|preferably|ideally)\b|ככל האפשר|אם אפשר|עדיף", clause):
            continue
        amount = re.search(
            r"\b(?:minimum (?:gap|interval) of|at least)\s+(\d+)\s+minutes?\b"
            r"|\b(\d+)[ -]minute\s+minimum (?:gap|interval)\b"
            r"|(?:לפחות|מרווח מינימלי של)\s+(\d+)\s+דקות",
            clause,
        )
        bounds = re.search(
            r"\bbetween\s+(?:the\s+)?(?:end|finish) of\s+(.+?)\s+and\s+(?:the\s+)?start of\s+(.+)$"
            r"|בין\s+(?:ה)?סיום\s+(.+?)\s+(?:ל(?:ה)?תחילת|ו(?:ה)?תחילת)\s+(.+)$",
            clause,
        )
        if not amount or not bounds:
            continue
        before, after = (value.strip(" \"'“”") for value in bounds.groups() if value is not None)
        predecessor = _resolve_id(before, activities)
        successor = _resolve_id(after, activities)
        value = next(value for value in amount.groups() if value is not None)
        if not predecessor or not successor or predecessor == successor:
            questions.append("Which two existing activities does the required gap apply to, and which finishes first?")
        elif len(value) > 4 or int(value) > 1440:
            questions.append("What is the required gap in minutes? Enter a value between 0 and 1,440.")
        else:
            edge = (predecessor, successor)
            gaps[edge] = max(int(value), gaps.get(edge, 0))
    return [SavedPrecedence(predecessor_id=first, successor_id=last, minimum_gap_minutes=gap)
            for (first, last), gap in gaps.items()]


def _explicit_preservation(event: Event, clauses: list[str], context: dict, questions: list[str]) -> list[ActivitySchedulingRule]:
    current = {row.id: row for row in event.activities}
    protected = set()
    zone = ZoneInfo(event.timezone)
    for clause in clauses:
        named_slot = re.fullmatch(
            r"(?:keep\s+(.+?)|(.+?)\s+must (?:stay|remain))\s+in\s+(.+?)\s+from\s+(\d\d:\d\d)\s+to\s+(\d\d:\d\d)",
            clause,
        )
        existing = re.fullmatch(
            r"all (?:times and rooms|rooms and times) are flexible except\s+(.+)"
            r"|(.+?)\s+must (?:stay|remain) at (?:its )?(?:current|existing|original) (?:time and room|room and time)",
            clause,
        )
        if not named_slot and not existing:
            continue
        if named_slot:
            imperative, subject, room, start, end = named_slot.groups()
            name = imperative or subject
        else:
            name = next(value for value in existing.groups() if value is not None)
        activity_id = _resolve_id(name.strip(" \"'“”"), context["activities"])
        activity = current.get(activity_id)
        if activity is None or not activity.starts_at or not activity.ends_at or not activity.room_id:
            questions.append("Which scheduled activity should stay at its current time and room?")
            continue
        if named_slot:
            room_id = _resolve_id(room.strip(" \"'“”"), [row for row in context["resources"] if row["kind"] == "ROOM"])
            clocks = tuple(as_utc(value).astimezone(zone).strftime("%H:%M") for value in (activity.starts_at, activity.ends_at))
            if room_id != activity.room_id or clocks != (start, end):
                questions.append(f"Should {activity.title} keep its current room and time, or move to the newly specified slot?")
                continue
        protected.add(activity.id)
    return [ActivitySchedulingRule(activity_id=key, preserve=True) for key in sorted(protected)]


def _equipment_facts(reported: ReportedUnavailability, kind: str, questions: list[str]):
    if kind != "EQUIPMENT":
        return None, []
    quantity, numbers = reported.unavailable_quantity, reported.unit_numbers
    if numbers and (len(set(numbers)) != len(numbers) or quantity not in (None, len(numbers))):
        questions.append(prose("Confirm the count and the distinct equipment unit numbers that are affected.",
                               "נא לאשר כמה יחידות ציוד אינן זמינות ואת המספרים של היחידות האלה."))
        return quantity, []
    return quantity or (len(numbers) if numbers else None), numbers


_REPORTED_SCHEDULE_BOUND = re.compile(
    r"(?:(?P<earliest>\b(?:no earlier than|not (?:begin |start )?before|at or after"
    r"|(?:cannot|can['’]t|can not) (?:begin|start) before)\b"
    r"|לא\s+(?:תתחיל\s+|יתחיל\s+|יכול(?:ה)?\s+להתחיל\s+)?לפני|אסור\s+להתחיל\s+לפני|לכל\s+המוקדם)"
    r"|(?P<latest>\b(?:no later than|not after|at or before)\b|לא\s+אחרי|לכל\s+המאוחר))"
    r"\s*(?:ב[־-]?)?(?P<hour>[01]?\d|2[0-3]):(?P<minute>[0-5]\d)(?![\d:+-])",
    re.I,
)


def _ground_reported_schedule_bounds(event, rules, text, activities, affected_id, questions):
    if re.search(r"\b(?:UTC|GMT)\b|[+-]\d{2}:\d{2}", text, re.I):
        return rules
    zone = ZoneInfo(event.timezone)
    bounds = {}
    for clause in re.split(r"[.!?;\n]+", text):
        if re.search(r"\b(?:prefer|if possible|ideally)\b|אם אפשר|עדיף|מעדיפ", clause, re.I):
            continue
        matches = list(_REPORTED_SCHEDULE_BOUND.finditer(clause))
        if not matches:
            continue
        normalized = f" {_key(clause.strip())} "
        names = [row["id"] for row in activities
                 if re.search(rf"(?<!\w){re.escape(_key(row['title']))}(?!\w)", normalized)]
        if len(names) > 1 or (not names and not affected_id):
            questions.append(prose("Which activity does this time limit apply to?",
                                   "לאיזו פעילות שייכת מגבלת השעה?"))
            continue
        target = names[0] if names else affected_id
        calendar_day = event_day_for_clock(text, event, zone)
        for match in matches:
            ends = re.search(r"\b(?:finish|end|conclude)\b|תסתיים|יסתיים|להסתיים|שעת הסיום",
                             clause[:match.start()], re.I)
            if bool(ends) == bool(match["earliest"]):
                continue  # Only start lower bounds and end upper bounds fit this contract.
            clock = time(int(match["hour"]), int(match["minute"]))
            instants = _utc_times(calendar_day, clock, zone) if calendar_day else set()
            if len(instants) != 1:
                questions.append(prose("Specify the date and UTC offset of the time limit.",
                                       "מה התאריך ומה ההיסט מ-UTC של מגבלת השעה?"))
                continue
            field = "earliest_start" if match["earliest"] else "latest_end"
            bounds.setdefault(target, {})[field] = instants.pop()
    if not bounds:
        return rules
    return rules.model_copy(update={"constraints": [
        *(rule.model_copy(update={field: None for field in bounds.get(rule.activity_id, {})})
          for rule in rules.constraints),
        *(ActivitySchedulingRule(activity_id=target, **fields) for target, fields in bounds.items()),
    ]})


def ground_incident(event: Event, extraction: IncidentExtraction, context: dict,
                    previous: ReportedUnavailability | None = None, *, report: str = "") -> IncidentFacts:
    activities = context["activities"]
    activity_id = _resolve_id(extraction.activity_id, activities)
    questions = list(extraction.clarification_questions)
    if extraction.activity_id and not activity_id:
        questions.append(prose("Which activity in this event is affected?", "איזו פעילות באירוע מושפעת?"))

    preserved = [
        _resolve_id(reference, activities) for reference in extraction.preserve_activity_ids
    ]
    if None in preserved:
        questions.append(prose("Which existing activities should stay fixed?", "אילו פעילויות צריכות להישאר בשיבוץ הקיים?"))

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
            subjects = {"ROOM": "חדר", "STAFF": "איש צוות", "EQUIPMENT": "פריט ציוד"}
            questions.append(prose(f"Which existing {kind.lower()} resource is unavailable?",
                                   f"איזה {subjects[kind]} באירוע אינו זמין?"))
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
        questions.append(prose("Which existing activities and rooms do the scheduling requirements refer to?",
                               "לאילו פעילויות וחדרים קיימים מתייחסות דרישות השיבוץ?"))
    else:
        rules = map_rules(rules, activity_ids, room_ids)
        rules = _ground_reported_schedule_bounds(event, rules, report, activities, activity_id, questions)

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


def speaker_delay_start(original_start: datetime | None, facts: IncidentFacts) -> datetime | None:
    """Return the strictest confirmed speaker arrival bound for this activity."""
    if original_start is None:
        return None
    original = as_utc(original_start)
    bounds = [as_utc(rule.earliest_start) for rule in facts.planning_rules.constraints
              if rule.activity_id == facts.activity_id and rule.earliest_start is not None]
    if facts.delay_minutes is not None:
        bounds.append(original + timedelta(minutes=facts.delay_minutes))
    latest = max(bounds, default=original)
    return latest if latest > original else None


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
    event: Event, extraction: ScenarioExtraction, context: dict, source: str
) -> ScenarioHypothesis:
    windows = []
    def is_baseline_policy(item: str) -> bool:
        phrase = _key(item).strip(". ")
        # A model can repeat several ordinary solver policies in one string.
        clauses = [clause.strip() for clause in phrase.split(";") if clause.strip()]
        if len(clauses) > 1:
            return all(is_baseline_policy(clause) for clause in clauses)
        if re.fullmatch(r"(?:minimi[sz]e (?:disruption|changes)|do not cancel (?:any )?activities)", phrase):
            return True
        if re.fullmatch(r"(?:(?:all|both|the) )?(?:activities|sessions) (?:can|may) be (?:rescheduled|moved)", phrase):
            return True
        if re.fullmatch(r"אפשר לשנות את (?:שעות וחדרי|זמני וחדרי|שעות|זמני|חדרי) הפעילויות"
                        r"(?: תוך שמירה על (?:המשכים|משך הפעילויות) ודרישות הציוד)?", phrase):
            return True
        if not re.match(r"^(?:preserve|keep|retain)\b", phrase):
            return False
        permitted = {"preserve", "keep", "retain", "all", "any", "the", "original", "existing", "and", "their",
                     "activity", "activities", "session", "sessions", "durations", "duration", "requirements",
                     "equipment", "staff", "dependencies", "constraints", "intact", "unchanged"}
        return set(re.findall(r"[a-z]+", phrase)) <= permitted

    questions = [*extraction.clarification_questions, *[
        f"This edit is outside the simulation's supported inputs: {item}"
        for item in extraction.unsupported_requirements
        if not is_baseline_policy(item)
    ]]
    for outage in extraction.unavailability:
        resource_id = _resolve_id(outage.resource_id, context["resources"])
        window, question = resolve_outage_window(event, outage.starts_at, outage.ends_at, infer_overnight=False)
        if not resource_id:
            questions.append(prose("Which existing resource is unavailable in this scenario?",
                                   "איזה משאב קיים אינו זמין בתרחיש הזה?"))
        if question:
            questions.append(question)
        if resource_id and window:
            row = next(row for row in context["resources"] if row["id"] == resource_id)
            quantity, numbers = _equipment_facts(outage, row["kind"], questions)
            if row["kind"] == "EQUIPMENT" and (
                (quantity or 0) > row["quantity"] or any(number > row["quantity"] for number in numbers)
            ):
                questions.append(prose(
                    f"Confirm the unavailable units of {row['name']}. The number must be within its inventory.",
                    f"כמה יחידות של {row['name']} אינן זמינות? המספר צריך להיות בטווח המלאי הקיים.",
                ))
                continue
            if row["kind"] == "EQUIPMENT" and row.get("quantity", 1) > 1 and quantity is None:
                questions.append(prose(f"How many units of {row['name']} are unavailable?",
                                       f"כמה יחידות של {row['name']} אינן זמינות?"))
                continue
            windows.append(
                Unavailability(resource_id=resource_id, starts_at=window[0], ends_at=window[1],
                               unavailable_quantity=quantity, unit_numbers=numbers)
            )
    from app.services.planning_rules import map_rules, merge_rules, rule_ids, rule_room_ids

    rules = extraction.planning_rules
    ids = {ref: _resolve_id(ref, context["activities"]) for ref in rule_ids(rules)}
    rooms = {ref: _resolve_id(ref, [row for row in context["resources"] if row["kind"] == "ROOM"])
             for ref in rule_room_ids(rules)}
    if None in ids.values() or None in rooms.values():
        questions.append(prose("Which existing activities and rooms do the hypothetical rules refer to?",
                               "לאילו פעילויות וחדרים קיימים מתייחסים כללי התרחיש?"))
        rules = type(rules)()
    else:
        rules = map_rules(rules, ids, rooms)
    activity_names = {row["id"]: row["title"] for row in context["activities"]}
    clauses = [part.strip() for part in re.split(r"[.!?;\n]", _key(source.replace("\n", "; ")))]
    explicit_gaps = _explicit_activity_gaps(clauses, context["activities"], questions)
    explicit_pairs = {(item.predecessor_id, item.successor_id) for item in explicit_gaps}
    rules = rules.model_copy(update={"dependencies": [
        *(item for item in rules.dependencies if (item.predecessor_id, item.successor_id) not in explicit_pairs),
        *explicit_gaps,
    ]})
    locking_clauses = [clause for clause in clauses if (
        re.search(r"\b(?:keep|stay|remain|preserve|fixed|unchanged|except|must not move)\b|שמור|לשמור|להשאיר|למעט|מלבד|לקבע", clause)
        and re.search(r"\b(?:times?|rooms?|slots?|schedule|placement|fixed|unchanged)\b|\d{1,2}:\d{2}|שעה|שעות|זמן|חדר|מיקום|שיבוץ|קבוע", clause)
    )]
    def confirms_placement(activity_id: str) -> bool:
        name = _key(activity_names[activity_id])
        for clause in locking_clauses:
            exception = re.search(r"\bexcept\b|למעט|מלבד", clause)
            if exception:
                if name in clause[exception.end():]:
                    return True
            elif name in clause or re.search(r"\b(?:all|both|every)\b|כל הפעילויות|שתיהן", clause):
                return True
        return False

    grounded_rules = [
        row.model_copy(update={"preserve": False}) if row.preserve and not confirms_placement(row.activity_id)
        else row for row in rules.constraints
    ]
    rules = rules.model_copy(update={"constraints": [row for row in grounded_rules
                                                     if row.model_dump(exclude={"activity_id"}, exclude_defaults=True)]})
    protected = _explicit_preservation(event, clauses, context, questions)
    delays = []
    for delay in extraction.speaker_delays:
        activity_id = _resolve_id(delay.activity_id, context["activities"])
        if not activity_id:
            questions.append(prose("Which activity is affected by the speaker delay?", "איזו פעילות מושפעת מהאיחור של המרצה?"))
        if delay.delay_minutes is None and not delay.earliest_start:
            questions.append(prose("How many minutes late will the speaker arrive, or what is the earliest start time?",
                                   "בכמה דקות המרצה יאחר, או מה שעת ההתחלה המוקדמת ביותר?"))
        if not activity_id:
            continue
        activity = next(row for row in event.activities if row.id == activity_id)
        earliest = []
        if delay.delay_minutes is not None and activity.starts_at:
            earliest.append(as_utc(activity.starts_at) + timedelta(minutes=delay.delay_minutes))
        if delay.earliest_start:
            zone = ZoneInfo(event.timezone)
            try:
                day, clock = _parse_reported_time(delay.earliest_start)
                day = day or as_utc(activity.starts_at or event.starts_at).astimezone(zone).date()
                arrivals = _utc_times(day, clock, zone)
                if len(arrivals) != 1:
                    raise ValueError("Arrival is ambiguous")
                earliest.append(arrivals.pop())
            except (ValueError, OverflowError):
                questions.append(f"What is the exact arrival time and date for {activity.title}?")
        if earliest:
            delays.append(ActivitySchedulingRule(activity_id=activity_id, earliest_start=max(earliest)))
        elif delay.delay_minutes is not None:
            questions.append(f"What is the earliest start time and date for {activity.title}?")
    return ScenarioHypothesis(
        changes=[type(row).model_validate(row.model_dump(exclude_none=True)) for row in extraction.changes],
        unavailability=windows,
        clarification_questions=list(dict.fromkeys(questions))[:10],
        planning_rules=merge_rules(rules, type(rules)(constraints=[*delays, *protected])),
    )
