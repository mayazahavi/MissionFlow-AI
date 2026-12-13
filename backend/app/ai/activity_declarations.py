import re

from app.ai.contracts import DraftActivity


_HEADER = re.compile(
    r"^\s*(?:(?:planned|required|event)\s+)?(?:activit(?:y|ies)|sessions?|פעילו(?:ת|יות)|מפגשים)\s*:\s*(.*)$",
    re.I,
)
_BULLET = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+(.+)$")
_DURATION = re.compile(r"\b(\d{1,5})\s*(?:minutes?|mins?|דקות|דקה)\b", re.I)
_ATTENDANCE = re.compile(
    r"\b(\d{1,7})\s*(?:attendees|guests|participants|people|משתתפים|משתתפות)\b", re.I
)
_REQUIREMENTS = re.compile(r"\b(?:requires?|needs?|דורש(?:ת|ים)?|נדרש(?:ת|ים)?)\b", re.I)


def activity_key(label: str) -> str:
    return " ".join(re.findall(r"\w+", label.casefold()))


def declared_activity_rows(text: str) -> dict[str, tuple[str, str]]:
    """Recognize explicitly labeled lists without treating resource bullets as activities."""
    rows = {}
    in_activities = False
    for line in text.splitlines():
        header = _HEADER.match(line)
        bullet = _BULLET.match(line)
        if header:
            in_activities = True
            entry = header[1]
        elif in_activities and bullet:
            entry = bullet[1]
        else:
            if line.strip():
                in_activities = False
            continue
        fields = re.split(r"\s*:\s*|\s+[–—-]\s+", entry, maxsplit=1)
        if len(fields) == 2 and 2 <= len(fields[0].strip()) <= 200:
            title = fields[0].strip().strip('*"“”')
            rows[activity_key(title)] = (title, fields[1])
    return rows


def missing_declared_activities(rows, activities):
    known = {activity_key(row.title): row for row in activities}
    return [
        f"{title}: {facts}"
        for key, (title, facts) in rows.items()
        if key not in known
        or (
            _REQUIREMENTS.search(facts)
            and not (known[key].requirements or known[key].resource_requirements)
        )
    ]


def reconcile_declared_activities(rows, extracted, previous):
    known = {activity_key(row.title): row for row in [*previous, *extracted]}
    result = list(extracted)
    unresolved = []
    for key, (title, facts) in rows.items():
        activity = known.get(key)
        duration_match, attendance_match = _DURATION.search(facts), _ATTENDANCE.search(facts)
        duration = (
            int(duration_match[1])
            if duration_match and 0 < int(duration_match[1]) <= 10_080
            else None
        )
        attendance = (
            int(attendance_match[1])
            if attendance_match and int(attendance_match[1]) <= 1_000_000
            else None
        )
        if activity is None:
            activity = DraftActivity(title=title, duration_minutes=duration, attendance=attendance)
            result.append(activity)
        elif activity in extracted:
            activity.duration_minutes = (
                activity.duration_minutes if activity.duration_minutes is not None else duration
            )
            activity.attendance = (
                activity.attendance if activity.attendance is not None else attendance
            )
        if _REQUIREMENTS.search(facts) and not (
            activity.requirements or activity.resource_requirements
        ):
            unresolved.append(
                f"Confirm the requirements for {title}. Provided details: {facts[:200]}"
            )
    return result, unresolved
