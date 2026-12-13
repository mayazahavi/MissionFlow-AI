from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from itertools import combinations
from typing import Any

from app.ai.contracts import Unavailability
from app.models import Activity, ActivityDependency, ActivityStatus, Event, Resource, ResourceKind
from app.schemas import ActivityChange, CrossActivityRules, ResourceRequirement, ValidationResult, Violation
from app.services.planning_rules import non_overlapping_pairs
from app.services.resource_requirements import missing_capabilities, supports_role, unmet_requirements


def as_utc(value: datetime | str) -> datetime:
    parsed = (
        datetime.fromisoformat(value.replace("Z", "+00:00")) if isinstance(value, str) else value
    )
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def available_windows(resource: Resource) -> list[tuple[datetime, datetime]]:
    windows = sorted((as_utc(row["start"]), as_utc(row["end"])) for row in resource.availability or [] if "start" in row and "end" in row)
    merged: list[tuple[datetime, datetime]] = []
    for start, end in windows:
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
        else:
            merged.append((start, end))
    return merged


def within_availability(resource: Resource, starts_at: datetime, ends_at: datetime) -> bool:
    return not resource.availability or any(start <= starts_at and ends_at <= end for start, end in available_windows(resource))


def capacity_segments(resource: Resource, start: datetime, end: datetime, closures=()):
    """Return continuous, half-open intervals with effective bookable capacity."""
    if end <= start:
        return []
    total = resource.quantity if resource.kind == ResourceKind.EQUIPMENT else 1
    windows = available_windows(resource) if resource.availability else [(start, end)]
    outages = [row for row in closures if row.resource_id == resource.id]
    points = sorted({
        start, end,
        *(value for window in windows for value in window if start < value < end),
        *(value for row in outages for value in (row.starts_at, row.ends_at) if start < value < end),
    })
    segments: list[tuple[datetime, datetime, int]] = []
    for left, right in zip(points, points[1:]):
        overlapping = [row for row in outages if intervals_overlap(left, right, row.starts_at, row.ends_at)]
        affected_units = {number for row in overlapping for number in row.unit_numbers}
        # Count-only reports can describe the same units as another report.
        pooled_loss = max((row.unavailable_quantity or total for row in overlapping if not row.unit_numbers), default=0)
        unavailable = max(len(affected_units), pooled_loss)
        capacity = max(0, total - unavailable) if any(a <= left and right <= b for a, b in windows) else 0
        if segments and segments[-1][2] == capacity:
            segments[-1] = (segments[-1][0], right, capacity)
        else:
            segments.append((left, right, capacity))
    return segments


def valid_outage_quantity(resource: Resource, outage: Unavailability) -> bool:
    return outage.unavailable_quantity is None or (
        resource.kind == ResourceKind.EQUIPMENT and outage.unavailable_quantity <= resource.quantity
        and all(number <= resource.quantity for number in outage.unit_numbers)
    )


@dataclass(slots=True)
class AssignmentPlan:
    resource_id: str
    units: int
    role: str = ""
    required_capability: str = ""


@dataclass(slots=True)
class ActivityPlan:
    id: str
    code: str
    title: str
    starts_at: datetime | None
    ends_at: datetime | None
    room_id: str | None
    expected_attendance: int
    locked: bool
    setup_minutes: int
    teardown_minutes: int
    required_capabilities: list[str] = field(default_factory=list)
    assignments: list[AssignmentPlan] = field(default_factory=list)
    resource_requirements: list[ResourceRequirement] = field(default_factory=list)

    @classmethod
    def from_model(cls, activity: Activity) -> ActivityPlan:
        return cls(
            id=activity.id,
            code=activity.code,
            title=activity.title,
            starts_at=as_utc(activity.starts_at) if activity.starts_at is not None else None,
            ends_at=as_utc(activity.ends_at) if activity.ends_at is not None else None,
            room_id=activity.room_id,
            expected_attendance=activity.expected_attendance,
            locked=activity.locked,
            setup_minutes=activity.setup_minutes,
            teardown_minutes=activity.teardown_minutes,
            required_capabilities=list(activity.required_capabilities or []),
            resource_requirements=[ResourceRequirement.model_validate(row) for row in activity.resource_requirements or []],
            assignments=[
                AssignmentPlan(
                    resource_id=item.resource_id,
                    units=item.units,
                    role=item.role,
                    required_capability=item.required_capability,
                )
                for item in activity.assignments
            ],
        )

    def occupied_interval(self) -> tuple[datetime, datetime]:
        return (
            self.starts_at - timedelta(minutes=self.setup_minutes),
            self.ends_at + timedelta(minutes=self.teardown_minutes),
        )


@dataclass(slots=True)
class PlanSnapshot:
    activities: dict[str, ActivityPlan]
    resources: dict[str, Resource]
    dependencies: list[ActivityDependency]
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    closures: tuple[Unavailability, ...] = ()
    planning_rules: CrossActivityRules = field(default_factory=CrossActivityRules)


def unnecessary_assignments(before: PlanSnapshot, after: PlanSnapshot, overrides=None) -> bool:
    """Reject automatically added units that can be removed while meeting demand."""
    for key, activity in after.activities.items():
        previous = overrides.get(key, before.activities[key].assignments) if overrides else before.activities[key].assignments
        for kind in (ResourceKind.STAFF, ResourceKind.EQUIPMENT):
            def in_kind(item):
                resource = after.resources.get(item.resource_id)
                return resource is not None and resource.kind == kind

            baseline = {row.resource_id: row.units for row in previous if in_kind(row)}
            assignments = [row for row in activity.assignments if in_kind(row)]
            if sum(row.units for row in assignments) <= sum(baseline.values()):
                continue
            requirements = [row for row in activity.resource_requirements if row.kind == kind]
            for row in assignments:
                if row.units <= baseline.get(row.resource_id, 0):
                    continue
                reduced = [item for item in assignments if item is not row]
                if row.units > 1:
                    reduced.append(replace(row, units=row.units - 1))
                if not unmet_requirements(requirements, reduced, after.resources):
                    return True
    return False


def intervals_overlap(
    first_start: datetime, first_end: datetime, second_start: datetime, second_end: datetime
) -> bool:
    return first_start < second_end and second_start < first_end


def affected_by(snapshot: PlanSnapshot, closure: Unavailability) -> list[str]:
    affected = []
    for activity in snapshot.activities.values():
        if activity.starts_at is None or activity.ends_at is None:
            continue
        if activity.room_id == closure.resource_id:
            starts, ends = activity.occupied_interval()
        elif any(item.resource_id == closure.resource_id for item in activity.assignments):
            starts, ends = activity.starts_at, activity.ends_at
        else:
            continue
        if intervals_overlap(starts, ends, closure.starts_at, closure.ends_at):
            affected.append(activity.id)
    return affected


class ConstraintService:
    """Canonical, deterministic C1-C5 validator."""

    def snapshot(self, event: Event) -> PlanSnapshot:
        closures = []
        for resource in event.resources:
            if not resource.is_active:
                continue
            for outage in resource.outages:
                start, end = as_utc(outage["starts_at"]), as_utc(outage["ends_at"])
                if outage["restored_at"]:
                    end = min(end, as_utc(outage["restored_at"]))
                if start < end:
                    closures.append(
                        Unavailability(resource_id=resource.id, starts_at=start, ends_at=end,
                                       unavailable_quantity=outage.get("unavailable_quantity"),
                                       unit_numbers=outage.get("unit_numbers", []))
                    )
        return PlanSnapshot(
            activities={
                item.id: ActivityPlan.from_model(item)
                for item in event.activities
                if item.status != ActivityStatus.CANCELLED
            },
            resources={item.id: item for item in event.resources if item.is_active},
            dependencies=[edge for activity in event.activities for edge in activity.predecessors],
            starts_at=as_utc(event.starts_at),
            ends_at=as_utc(event.ends_at),
            closures=tuple(closures),
            planning_rules=CrossActivityRules.model_validate(event.planning_rules or {}),
        )

    def apply_changes(
        self, snapshot: PlanSnapshot, changes: Iterable[ActivityChange | dict[str, Any]]
    ) -> tuple[PlanSnapshot, list[Violation]]:
        updated = {
            activity_id: replace(activity) for activity_id, activity in snapshot.activities.items()
        }
        preflight: list[Violation] = []
        seen = set()
        for raw_change in changes:
            change = (
                raw_change
                if isinstance(raw_change, ActivityChange)
                else ActivityChange.model_validate(raw_change)
            )
            if change.activity_id in seen:
                preflight.append(
                    Violation(
                        rule_id="C5",
                        code="DUPLICATE_CHANGE",
                        message="Supply only one change per activity.",
                        activity_ids=[change.activity_id],
                    )
                )
                continue
            seen.add(change.activity_id)
            original = snapshot.activities.get(change.activity_id)
            if original is None:
                preflight.append(
                    Violation(
                        rule_id="C5",
                        code="UNKNOWN_ACTIVITY",
                        message=f"Activity {change.activity_id} does not belong to this event.",
                        activity_ids=[change.activity_id],
                    )
                )
                continue
            candidate = replace(original, assignments=list(original.assignments))
            changed_operational_field = False
            if change.starts_at is not None:
                candidate.starts_at = as_utc(change.starts_at)
                changed_operational_field |= candidate.starts_at != original.starts_at
            if change.ends_at is not None:
                candidate.ends_at = as_utc(change.ends_at)
                changed_operational_field |= candidate.ends_at != original.ends_at
            if "room_id" in change.model_fields_set:
                candidate.room_id = change.room_id
                changed_operational_field |= candidate.room_id != original.room_id
            if change.assignments is not None:
                candidate.assignments = [
                    AssignmentPlan(**item.model_dump()) for item in change.assignments
                ]
            elif change.assignment_resource_ids is not None:
                previous = {item.resource_id: item for item in original.assignments}
                candidate.assignments = [
                    previous.get(resource_id, AssignmentPlan(resource_id=resource_id, units=1))
                    for resource_id in change.assignment_resource_ids
                ]
            changed_operational_field |= sorted(
                (item.resource_id, item.units, item.role, item.required_capability)
                for item in candidate.assignments
            ) != sorted(
                (item.resource_id, item.units, item.role, item.required_capability)
                for item in original.assignments
            )
            if original.locked and changed_operational_field:
                preflight.append(
                    Violation(
                        rule_id="C5",
                        code="LOCKED_ACTIVITY",
                        message=f"{original.title} is locked and cannot be moved or reassigned.",
                        activity_ids=[original.id],
                    )
                )
            updated[original.id] = candidate
        return (
            PlanSnapshot(
                activities=updated,
                resources=snapshot.resources,
                dependencies=snapshot.dependencies,
                starts_at=snapshot.starts_at,
                ends_at=snapshot.ends_at,
                closures=snapshot.closures,
                planning_rules=snapshot.planning_rules,
            ),
            preflight,
        )

    def validate_event(
        self,
        event: Event,
        changes: Iterable[ActivityChange | dict[str, Any]] = (),
    ) -> ValidationResult:
        base = self.snapshot(event)
        proposed, preflight = self.apply_changes(base, changes)
        return self.validate_snapshot(proposed, preflight)

    def validate_snapshot(
        self, snapshot: PlanSnapshot, preflight: Iterable[Violation] = ()
    ) -> ValidationResult:
        violations = list(preflight)
        violations.extend(self._validate_activity_bounds(snapshot))
        scheduled = replace(
            snapshot,
            activities={
                key: item
                for key, item in snapshot.activities.items()
                if item.starts_at is not None and item.ends_at is not None
            },
        )
        violations.extend(self._validate_rooms(scheduled))
        gap = timedelta(minutes=scheduled.planning_rules.minimum_room_gap_minutes)
        if gap:
            booked = defaultdict(list)
            for activity in scheduled.activities.values():
                if activity.room_id:
                    booked[activity.room_id].append((*activity.occupied_interval(), activity.id))
            for room_id, intervals in booked.items():
                ordered = sorted(intervals)
                for left, right in zip(ordered, ordered[1:]):
                    if left[1] <= right[0] < left[1] + gap:
                        room = scheduled.resources.get(room_id)
                        violations.append(
                            Violation(
                                rule_id="C1",
                                code="ROOM_TURNAROUND",
                                message=f"{room.name if room else 'This room'} needs a longer break between bookings.",
                                activity_ids=[left[2], right[2]],
                                resource_ids=[room_id],
                            )
                        )
        violations.extend(self._validate_assignments(scheduled))
        violations.extend(self._validate_dependencies(scheduled))
        for rule in scheduled.planning_rules.constraints:
            activity = scheduled.activities.get(rule.activity_id)
            if activity is None:
                continue
            required_room = scheduled.resources.get(rule.room_id) if rule.room_id else None
            if rule.room_id and activity.room_id != rule.room_id:
                violations.append(Violation(
                    rule_id="C5", code="REQUIRED_ACTIVITY_ROOM",
                    message=f"{activity.title} must use {required_room.name if required_room else 'its required room'}.",
                    activity_ids=[activity.id], resource_ids=[rule.room_id],
                ))
            if (
                (rule.earliest_start and activity.starts_at < rule.earliest_start)
                or (rule.latest_end and activity.ends_at > rule.latest_end)
                or (rule.fixed_start and activity.starts_at != rule.fixed_start)
                or (rule.fixed_end and activity.ends_at != rule.fixed_end)
            ):
                violations.append(Violation(
                    rule_id="C5", code="REQUIRED_ACTIVITY_TIME",
                    message=f"{activity.title} must follow its saved timing requirement.",
                    activity_ids=[activity.id], interval_start=activity.starts_at,
                    interval_end=activity.ends_at,
                ))
        for first, second in non_overlapping_pairs(scheduled.planning_rules, scheduled.activities):
            left, right = scheduled.activities[first], scheduled.activities[second]
            if intervals_overlap(left.starts_at, left.ends_at, right.starts_at, right.ends_at):
                violations.append(
                    Violation(
                        rule_id="C5",
                        code="ACTIVITY_OVERLAP",
                        message=f"{left.title} and {right.title} must run at separate times.",
                        activity_ids=[first, second],
                    )
                )
        for closure in scheduled.closures:
            resource = scheduled.resources[closure.resource_id]
            if resource.kind == ResourceKind.EQUIPMENT:
                continue
            for activity_id in affected_by(scheduled, closure):
                activity = scheduled.activities[activity_id]
                violations.append(
                    Violation(
                        rule_id={
                            ResourceKind.ROOM: "C1",
                            ResourceKind.STAFF: "C2",
                            ResourceKind.EQUIPMENT: "C3",
                        }[resource.kind],
                        code="RESOURCE_OUTAGE",
                        message=f"{activity.title} uses {resource.name} during an approved outage.",
                        activity_ids=[activity.id],
                        resource_ids=[resource.id],
                        interval_start=closure.starts_at,
                        interval_end=closure.ends_at,
                    )
                )
        unique: dict[tuple[Any, ...], Violation] = {}
        for violation in violations:
            key = (
                violation.rule_id,
                violation.code,
                tuple(sorted(violation.activity_ids)),
                tuple(sorted(violation.resource_ids)),
                violation.interval_start,
                violation.interval_end,
            )
            unique[key] = violation
        ordered = sorted(
            unique.values(),
            key=lambda item: (item.rule_id, item.code, item.activity_ids, item.resource_ids),
        )
        return ValidationResult(feasible=not ordered, violations=ordered)

    def _validate_activity_bounds(self, snapshot: PlanSnapshot) -> list[Violation]:
        violations: list[Violation] = []
        for activity in snapshot.activities.values():
            if activity.starts_at is None or activity.ends_at is None:
                violations.append(
                    Violation(
                        rule_id="C5",
                        code="UNSCHEDULED_ACTIVITY",
                        message=f"{activity.title} needs a time slot.",
                        activity_ids=[activity.id],
                    )
                )
                continue
            if activity.room_id is None:
                violations.append(
                    Violation(
                        rule_id="C4",
                        code="MISSING_ROOM",
                        message=f"{activity.title} needs a room.",
                        activity_ids=[activity.id],
                    )
                )
            occupied_start, occupied_end = activity.occupied_interval()
            if (snapshot.starts_at is not None and occupied_start < snapshot.starts_at) or (
                snapshot.ends_at is not None and occupied_end > snapshot.ends_at
            ):
                violations.append(
                    Violation(
                        rule_id="C5",
                        code="OUTSIDE_EVENT",
                        message=f"{activity.title} or its buffers exceed event hours.",
                        activity_ids=[activity.id],
                        interval_start=occupied_start,
                        interval_end=occupied_end,
                    )
                )
            if activity.ends_at <= activity.starts_at:
                violations.append(
                    Violation(
                        rule_id="C5",
                        code="INVALID_DURATION",
                        message=f"{activity.title} must end after it starts.",
                        activity_ids=[activity.id],
                        interval_start=activity.starts_at,
                        interval_end=activity.ends_at,
                    )
                )
        return violations

    def _validate_rooms(self, snapshot: PlanSnapshot) -> list[Violation]:
        violations: list[Violation] = []
        by_room: dict[str, list[ActivityPlan]] = defaultdict(list)
        for activity in snapshot.activities.values():
            if activity.room_id is None:
                continue
            room = snapshot.resources.get(activity.room_id)
            if room is None or room.kind != ResourceKind.ROOM:
                violations.append(
                    Violation(
                        rule_id="C1",
                        code="INVALID_ROOM",
                        message=f"{activity.title} references a missing or non-room resource.",
                        activity_ids=[activity.id],
                        resource_ids=[activity.room_id],
                    )
                )
                continue
            by_room[room.id].append(activity)
            occupied_start, occupied_end = activity.occupied_interval()
            if not within_availability(room, occupied_start, occupied_end):
                violations.append(Violation(
                    rule_id="C1", code="ROOM_UNAVAILABLE",
                    message=f"{room.name} is unavailable for {activity.title}, including setup and teardown.",
                    activity_ids=[activity.id], resource_ids=[room.id],
                    interval_start=occupied_start, interval_end=occupied_end,
                ))
            if room.capacity is not None and activity.expected_attendance > room.capacity:
                violations.append(
                    Violation(
                        rule_id="C4",
                        code="ROOM_CAPACITY",
                        message=(
                            f"{room.name} holds {room.capacity}, below the "
                            f"{activity.expected_attendance} expected for {activity.title}."
                        ),
                        activity_ids=[activity.id],
                        resource_ids=[room.id],
                        details={
                            "capacity": room.capacity,
                            "expected_attendance": activity.expected_attendance,
                        },
                    )
                )
            missing = missing_capabilities(activity.required_capabilities, room.capabilities or [])
            if missing:
                violations.append(
                    Violation(
                        rule_id="C3",
                        code="MISSING_CAPABILITY",
                        message=f"{room.name} lacks required capabilities: {', '.join(missing)}.",
                        activity_ids=[activity.id],
                        resource_ids=[room.id],
                        details={"missing_capabilities": missing},
                    )
                )
        for room_id, activities in by_room.items():
            for first, second in combinations(
                sorted(activities, key=lambda item: item.starts_at), 2
            ):
                first_start, first_end = first.occupied_interval()
                second_start, second_end = second.occupied_interval()
                if intervals_overlap(first_start, first_end, second_start, second_end):
                    violations.append(
                        Violation(
                            rule_id="C1",
                            code="ROOM_OVERLAP",
                            message=(
                                f"{first.title} and {second.title} overlap in "
                                f"{snapshot.resources[room_id].name}, including setup/teardown."
                            ),
                            activity_ids=[first.id, second.id],
                            resource_ids=[room_id],
                            interval_start=max(first_start, second_start),
                            interval_end=min(first_end, second_end),
                        )
                    )
        return violations

    def _validate_assignments(self, snapshot: PlanSnapshot) -> list[Violation]:
        violations: list[Violation] = []
        by_resource: dict[str, list[tuple[ActivityPlan, AssignmentPlan]]] = defaultdict(list)
        for activity in snapshot.activities.values():
            for kind, missing in unmet_requirements(activity.resource_requirements, activity.assignments, snapshot.resources).items():
                violations.append(Violation(
                    rule_id="C2" if kind == ResourceKind.STAFF else "C3",
                    code="UNASSIGNED_STAFF" if kind == ResourceKind.STAFF else "UNASSIGNED_EQUIPMENT",
                    message=f"{activity.title} still needs {', '.join(missing)}.", activity_ids=[activity.id],
                ))
            for assignment in activity.assignments:
                resource = snapshot.resources.get(assignment.resource_id)
                if resource is None:
                    violations.append(
                        Violation(
                            rule_id="C3",
                            code="UNKNOWN_RESOURCE",
                            message=f"{activity.title} references an unknown assigned resource.",
                            activity_ids=[activity.id],
                            resource_ids=[assignment.resource_id],
                        )
                    )
                    continue
                if resource.kind == ResourceKind.ROOM:
                    violations.append(
                        Violation(
                            rule_id="C3",
                            code="INVALID_ASSIGNMENT",
                            message=f"{activity.title} must use a staff or equipment assignment.",
                            activity_ids=[activity.id],
                            resource_ids=[resource.id],
                        )
                    )
                    continue
                if resource.kind == ResourceKind.STAFF and assignment.units != 1:
                    violations.append(
                        Violation(
                            rule_id="C2",
                            code="INVALID_STAFF_UNITS",
                            message=f"{activity.title} has an invalid staff unit count.",
                            activity_ids=[activity.id],
                            resource_ids=[resource.id],
                        )
                    )
                if not supports_role(resource, assignment.role):
                    violations.append(
                        Violation(
                            rule_id="C2",
                            code="REQUIRED_ROLE_MISSING",
                            message=f"{resource.name} is not configured for the {assignment.role} role needed by {activity.title}.",
                            activity_ids=[activity.id],
                            resource_ids=[resource.id],
                        )
                    )
                if (
                    assignment.required_capability
                    and missing_capabilities([assignment.required_capability], resource.capabilities)
                ):
                    violations.append(
                        Violation(
                            rule_id="C2" if resource.kind == ResourceKind.STAFF else "C3",
                            code="REQUIRED_CAPABILITY_MISSING",
                            message=f"{resource.name} lacks {assignment.required_capability} required by {activity.title}.",
                            activity_ids=[activity.id],
                            resource_ids=[resource.id],
                        )
                    )
                by_resource[resource.id].append((activity, assignment))
                if resource.kind == ResourceKind.STAFF and not within_availability(resource, activity.starts_at, activity.ends_at):
                    rule_id = "C2" if resource.kind == ResourceKind.STAFF else "C3"
                    violations.append(
                        Violation(
                            rule_id=rule_id,
                            code="RESOURCE_UNAVAILABLE",
                            message=f"{resource.name} is unavailable for {activity.title}.",
                            activity_ids=[activity.id],
                            resource_ids=[resource.id],
                            interval_start=activity.starts_at,
                            interval_end=activity.ends_at,
                        )
                    )
        for resource_id, bookings in by_resource.items():
            resource = snapshot.resources[resource_id]
            if resource.kind == ResourceKind.STAFF:
                for (first, _), (second, _) in combinations(bookings, 2):
                    if intervals_overlap(
                        first.starts_at, first.ends_at, second.starts_at, second.ends_at
                    ):
                        violations.append(
                            Violation(
                                rule_id="C2",
                                code="STAFF_DOUBLE_BOOKED",
                                message=(
                                    f"{resource.name} is assigned to overlapping activities "
                                    f"{first.title} and {second.title}."
                                ),
                                activity_ids=[first.id, second.id],
                                resource_ids=[resource_id],
                                interval_start=max(first.starts_at, second.starts_at),
                                interval_end=min(first.ends_at, second.ends_at),
                            )
                        )
                continue
            booked = [(activity.occupied_interval(), activity, assignment) for activity, assignment in bookings]
            segments = capacity_segments(resource, min(window[0] for window, _, _ in booked),
                                         max(window[1] for window, _, _ in booked), snapshot.closures)
            boundaries = sorted({time for start, end, _ in segments for time in (start, end)}
                                | {time for window, _, _ in booked for time in window})
            for start, end in zip(boundaries, boundaries[1:], strict=False):
                if start == end:
                    continue
                active = [
                    (activity, assignment)
                    for (opens, closes), activity, assignment in booked
                    if intervals_overlap(opens, closes, start, end)
                ]
                total = sum(assignment.units for _, assignment in active)
                capacity = next(units for opens, closes, units in segments if opens <= start < closes)
                if total > capacity:
                    violations.append(
                        Violation(
                            rule_id="C3",
                            code="RESOURCE_OUTAGE" if capacity == 0 and within_availability(resource, start, end) else "EQUIPMENT_CAPACITY",
                            message=(
                                f"{resource.name} needs {total} {'unit' if total == 1 else 'units'} but only "
                                f"{capacity} {'is' if capacity == 1 else 'are'} available."
                            ),
                            activity_ids=[activity.id for activity, _ in active],
                            resource_ids=[resource_id],
                            interval_start=start,
                            interval_end=end,
                            details={"required_units": total, "available_units": capacity, "total_units": resource.quantity},
                        )
                    )
        return violations

    def _validate_dependencies(self, snapshot: PlanSnapshot) -> list[Violation]:
        violations: list[Violation] = []
        for edge in [*snapshot.dependencies, *snapshot.planning_rules.dependencies]:
            predecessor = snapshot.activities.get(edge.predecessor_id)
            successor = snapshot.activities.get(edge.successor_id)
            if predecessor is None or successor is None:
                continue
            earliest = predecessor.ends_at + timedelta(minutes=edge.minimum_gap_minutes)
            if successor.starts_at < earliest:
                actual = round((successor.starts_at - predecessor.ends_at).total_seconds() / 60, 2)
                actual_duration = f"{abs(actual):g} {'minute' if abs(actual) == 1 else 'minutes'}"
                minimum_unit = "minute" if edge.minimum_gap_minutes == 1 else "minutes"
                gap = f"The proposed gap is {actual_duration}." if actual >= 0 else (
                    f"The earlier activity still has {actual_duration} left at the proposed start."
                )
                violations.append(
                    Violation(
                        rule_id="C5",
                        code="DEPENDENCY_ORDER",
                        message=(
                            f"{successor.title} must start at least {edge.minimum_gap_minutes} {minimum_unit} "
                            f"after {predecessor.title} ends. {gap}"
                        ),
                        activity_ids=[predecessor.id, successor.id],
                        interval_start=successor.starts_at,
                        interval_end=earliest,
                        details={"minimum_gap_minutes": edge.minimum_gap_minutes, "actual_gap_minutes": actual},
                    )
                )
        return violations

def has_dependency_cycle(edges: Iterable[tuple[str, str]]) -> bool:
    graph: dict[str, set[str]] = defaultdict(set)
    nodes: set[str] = set()
    for predecessor, successor in edges:
        graph[predecessor].add(successor)
        nodes.update((predecessor, successor))
    visiting: set[str] = set()
    visited: set[str] = set()

    def visit(node: str) -> bool:
        if node in visiting:
            return True
        if node in visited:
            return False
        visiting.add(node)
        if any(visit(next_node) for next_node in graph[node]):
            return True
        visiting.remove(node)
        visited.add(node)
        return False

    return any(visit(node) for node in nodes)


def canonical_diff(
    event: Event, changes: Iterable[ActivityChange | dict[str, Any]]
) -> list[dict[str, Any]]:
    activities = {activity.id: activity for activity in event.activities}
    diff: list[dict[str, Any]] = []
    for raw_change in changes:
        change = (
            raw_change
            if isinstance(raw_change, ActivityChange)
            else ActivityChange.model_validate(raw_change)
        )
        activity = activities.get(change.activity_id)
        if activity is None:
            continue
        fields: dict[str, dict[str, Any]] = {}
        if change.starts_at is not None and (
            activity.starts_at is None or as_utc(change.starts_at) != as_utc(activity.starts_at)
        ):
            fields["starts_at"] = {
                "before": (as_utc(activity.starts_at).isoformat() if activity.starts_at else None),
                "after": as_utc(change.starts_at).isoformat(),
            }
        if change.ends_at is not None and (
            activity.ends_at is None or as_utc(change.ends_at) != as_utc(activity.ends_at)
        ):
            fields["ends_at"] = {
                "before": (as_utc(activity.ends_at).isoformat() if activity.ends_at else None),
                "after": as_utc(change.ends_at).isoformat(),
            }
        if "room_id" in change.model_fields_set and change.room_id != activity.room_id:
            fields["room_id"] = {"before": activity.room_id, "after": change.room_id}
        if change.assignments is not None:
            before = sorted(
                [
                    {
                        "resource_id": row.resource_id,
                        "units": row.units,
                        "role": row.role,
                        "required_capability": row.required_capability,
                    }
                    for row in activity.assignments
                ],
                key=lambda row: row["resource_id"],
            )
            after = sorted(
                [row.model_dump(mode="json") for row in change.assignments],
                key=lambda row: row["resource_id"],
            )
            if before != after:
                fields["assignments"] = {"before": before, "after": after}
        elif change.assignment_resource_ids is not None:
            before = sorted(item.resource_id for item in activity.assignments)
            after = sorted(change.assignment_resource_ids)
            if before != after:
                fields["assignment_resource_ids"] = {"before": before, "after": after}
        if fields:
            diff.append(
                {
                    "activity_id": activity.id,
                    "activity_code": activity.code,
                    "activity_title": activity.title,
                    "fields": fields,
                }
            )
    return sorted(diff, key=lambda item: item["activity_id"])


def disruption_scales(event: Event) -> tuple[int, float, int]:
    active = [item for item in event.activities if item.status != ActivityStatus.CANCELLED]
    return (
        max(1, len(active)),
        max(60, (as_utc(event.ends_at) - as_utc(event.starts_at)).total_seconds()),
        max(1, sum(len(item.assignments) for item in active)),
    )


def impact_for_diff(
    diff: list[dict[str, Any]],
    event: Event | None = None,
    weights: tuple[int, int, int, int] = (40, 30, 20, 10),
    *,
    simulation_score: bool = False,
) -> dict[str, Any]:
    total_delay = 0
    total_advance = 0
    timed_assignments = 0
    room_moves = 0
    room_assignments = 0
    staff_reassignments = 0
    equipment_reassignments = 0
    resource_kinds = {resource.id: resource.kind for resource in event.resources} if event else {}
    weighted_activities = (
        {row.id: max(1, row.priority) for row in event.activities} if event else {}
    )
    weighted_deviation = 0.0
    for item in diff:
        fields = item["fields"]
        if "starts_at" in fields and fields["starts_at"]["before"]:
            before = as_utc(fields["starts_at"]["before"])
            after = as_utc(fields["starts_at"]["after"])
            shift = (after - before).total_seconds() / 60
            total_delay += max(0, shift)
            total_advance += max(0, -shift)
            weighted_deviation += abs(shift) * weighted_activities.get(item["activity_id"], 1)
        elif "starts_at" in fields:
            timed_assignments += 1
        if room := fields.get("room_id"):
            room_moves += int(bool(room["before"]))
            room_assignments += int(not room["before"] and bool(room["after"]))
        previous, replacement = {}, {}
        if "assignment_resource_ids" in fields:
            previous = {key: 1 for key in fields["assignment_resource_ids"]["before"]}
            replacement = {key: 1 for key in fields["assignment_resource_ids"]["after"]}
        if "assignments" in fields:
            previous = {row["resource_id"]: row["units"] for row in fields["assignments"]["before"]}
            replacement = {
                row["resource_id"]: row["units"] for row in fields["assignments"]["after"]
            }
        for kind in (ResourceKind.STAFF, ResourceKind.EQUIPMENT):
            removed = added = 0
            for key in previous.keys() | replacement.keys():
                if resource_kinds.get(key, ResourceKind.STAFF) == kind:
                    delta = replacement.get(key, 0) - previous.get(key, 0)
                    removed += max(0, -delta)
                    added += max(0, delta)
            if kind == ResourceKind.STAFF:
                staff_reassignments += max(removed, added)
            else:
                equipment_reassignments += max(removed, added)
    changed = len({item["activity_id"] for item in diff})
    if event is not None:
        activity_scale, seconds_scale, assignment_scale = disruption_scales(event)
        minutes_scale = seconds_scale / 60
    else:
        activity_scale = assignment_scale = max(1, changed)
        minutes_scale = max(1, total_delay)
    score = (
        weights[0] * changed / activity_scale
        + weights[1] * (total_delay if simulation_score else weighted_deviation) / minutes_scale
        + weights[2] * room_moves / activity_scale
        + weights[3] * (staff_reassignments + (0 if simulation_score else equipment_reassignments)) / assignment_scale
    )
    return {
        "changed_activities": changed,
        "total_delay_minutes": round(total_delay, 2),
        "total_advance_minutes": round(total_advance, 2),
        "absolute_shift_minutes": total_delay + total_advance if simulation_score else round(total_delay + total_advance, 2),
        "room_moves": room_moves,
        "room_assignments": room_assignments,
        "activities_scheduled": timed_assignments,
        "staff_reassignments": staff_reassignments,
        "equipment_reassignments": equipment_reassignments,
        "disruption_score": score if simulation_score else round(score, 2),
    }
