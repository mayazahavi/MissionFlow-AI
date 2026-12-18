from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, replace
from datetime import timedelta
from zoneinfo import ZoneInfo

from ortools.sat.python import cp_model

from app.ai.contracts import IncidentFacts, LogisticsStrategies, PlanningIntent, Unavailability
from app.ai.incident_facts import speaker_delay_start
from app.models import ActivityStatus, Event, ResourceKind
from app.schemas import ActivityChange, AssignmentInput
from app.services.constraints import ConstraintService, as_utc, canonical_diff, capacity_segments, disruption_scales, impact_for_diff, unnecessary_assignments
from app.services.planning_rules import merge_rules, non_overlapping_pairs
from app.services.resource_requirements import capability_key, matches_requirement, missing_capabilities, requirement_label, supports_role
from app.services.schedule_diagnostics import availability_message, fixed_capacity_issue, fixed_demands


@dataclass
class SearchResult:
    status: str
    solutions: list[list[ActivityChange]]
    reason: str | None = None


def schedule_search_limit_reason(event: Event) -> str | None:
    horizon = as_utc(event.ends_at) - as_utc(event.starts_at)
    activity_count = sum(row.status != ActivityStatus.CANCELLED for row in event.activities)
    room_count = sum(row.is_active and row.kind == ResourceKind.ROOM for row in event.resources)
    if horizon > timedelta(days=31) or activity_count > 100 or room_count > 50:
        return "AI scheduling supports up to 31 days, 100 activities and 50 rooms per request."
    return None


def validate_incident_restrictions(
    event: Event,
    facts: IncidentFacts,
    changes: list[ActivityChange],
    constraints: ConstraintService,
) -> bool:
    original = constraints.snapshot(event)
    proposed, preflight = constraints.apply_changes(original, changes)
    if preflight:
        return False
    if unnecessary_assignments(original, proposed):
        return False
    required_rules = merge_rules(original.planning_rules, facts.planning_rules)
    closures = (*proposed.closures, facts.unavailability) if facts.unavailability else proposed.closures
    if not constraints.validate_snapshot(replace(proposed, planning_rules=required_rules, closures=closures)).feasible:
        return False
    protected = {*facts.preserve_activity_ids, *(rule.activity_id for rule in facts.planning_rules.constraints if rule.preserve)}
    for activity_id in protected:
        if (
            activity_id not in original.activities
            or original.activities[activity_id] != proposed.activities[activity_id]
        ):
            return False
    if facts.type == "SPEAKER_DELAY":
        before = original.activities.get(facts.activity_id)
        after = proposed.activities.get(facts.activity_id)
        bound = speaker_delay_start(before.starts_at, facts) if before else None
        return bool(after and after.starts_at and bound and after.starts_at >= bound)
    return facts.unavailability is not None


def follows_planning_intent(
    event: Event, changes: list[ActivityChange], intent: PlanningIntent
) -> bool:
    constraints = ConstraintService()
    before = constraints.snapshot(event)
    after, errors = constraints.apply_changes(before, changes)
    if errors:
        return False
    rules = merge_rules(before.planning_rules, intent)
    if not constraints.validate_snapshot(replace(after, planning_rules=rules)).feasible:
        return False
    for rule in intent.constraints:
        activity = after.activities.get(rule.activity_id)
        if activity is None or activity.starts_at is None or activity.ends_at is None:
            return False
        if (
            (rule.preserve and activity != before.activities[rule.activity_id])
            or (rule.room_id and activity.room_id != rule.room_id)
            or (rule.earliest_start and activity.starts_at < rule.earliest_start)
            or (rule.latest_end and activity.ends_at > rule.latest_end)
        ):
            return False
    for edge in intent.dependencies:
        predecessor = after.activities.get(edge.predecessor_id)
        successor = after.activities.get(edge.successor_id)
        if (
            predecessor is None
            or successor is None
            or not predecessor.ends_at
            or not successor.starts_at
        ):
            return False
        if successor.starts_at < predecessor.ends_at + timedelta(minutes=edge.minimum_gap_minutes):
            return False
    return True


def solve_schedule(
    event: Event,
    intent: PlanningIntent,
    logistics: LogisticsStrategies,
    *,
    facts: IncidentFacts | None = None,
    closures: tuple[Unavailability, ...] = (),
    assignment_overrides: dict[str, list[AssignmentInput]] | None = None,
    limit: int = 1,
    time_limit: float = 1.5,
    seed: int = 23,
    impact_weights: tuple[int, int, int, int] = (40, 30, 20, 10),
    prioritize_preferences: bool = False,
) -> SearchResult:
    """Build a finite CP-SAT model with whole-second starts and fixed workload duration."""
    items = sorted(
        (a for a in event.activities if a.status != ActivityStatus.CANCELLED), key=lambda a: a.id
    )
    rooms = sorted(
        (r for r in event.resources if r.is_active and r.kind == ResourceKind.ROOM),
        key=lambda r: r.id,
    )
    by_resource = {r.id: r for r in event.resources if r.is_active}
    if not items or not rooms:
        return SearchResult(
            "MISSING_DATA", [], "Add activities with durations and at least one room with capacity."
        )
    origin = as_utc(event.starts_at)
    minute = 60

    def offset(value):
        return int((as_utc(value) - origin).total_seconds())

    horizon = offset(event.ends_at)
    if reason := schedule_search_limit_reason(event):
        return SearchResult("SEARCH_LIMIT", [], reason)
    activity_scale, seconds_scale, assignment_scale = disruption_scales(event)
    precision = 100_000_000
    changed_cost = round(precision * impact_weights[0] / activity_scale)
    time_cost = round(precision * impact_weights[1] / seconds_scale)
    room_cost = round(precision * impact_weights[2] / activity_scale)
    resource_delta_cost = round(precision * impact_weights[3] / (2 * assignment_scale))
    start_preference_cost = round(precision * 40 / seconds_scale) if prioritize_preferences else 1
    room_preference_cost = round(precision * 20 / activity_scale) if prioritize_preferences else 60
    model = cp_model.CpModel()
    variables = {}
    room_blocks = defaultdict(list)
    assignment_blocks = defaultdict(list)
    assignment_units = defaultdict(list)
    objective = []
    delay_objective = []
    room_objective = []
    constraints = ConstraintService()
    snapshot = constraints.snapshot(event)
    rules = merge_rules(snapshot.planning_rules, intent)
    if facts:
        rules = merge_rules(rules, facts.planning_rules)
    assignment_overrides = assignment_overrides or {}
    closures = (*snapshot.closures, *closures)
    by_preferences = defaultdict(list)
    for preference in rules.constraints:
        by_preferences[preference.activity_id].append(preference)
    room_preferences = {(entry.activity_id, entry.room_id) for entry in logistics.preferred_rooms}
    replacement_preferences = {
        (entry.activity_id, entry.resource_id, entry.replacement_id)
        for entry in logistics.replacements
    }
    if facts and facts.unavailability:
        closures = (*closures, facts.unavailability)
    schedule_end = as_utc(event.ends_at)
    capacity = {resource.id: capacity_segments(resource, origin, schedule_end, closures)
                for resource in by_resource.values()}
    availability = {key: [(offset(start), offset(end)) for start, end, units in segments if units]
                    for key, segments in capacity.items()}
    fixed_resource_demands = []
    fixed_times = {}
    zone = ZoneInfo(event.timezone)

    def restrict_window(resource, start, length, selected):
        if resource.kind == ResourceKind.EQUIPMENT:
            return []
        windows = availability[resource.id]
        permitted = [(opens, closes - length) for opens, closes in windows if opens + length <= closes]
        if permitted and windows != [(0, horizon)]:
            model.add_linear_expression_in_domain(start, cp_model.Domain.from_intervals(permitted)).only_enforce_if(selected)
        elif not permitted:
            model.add(selected == 0)
        return permitted

    for activity in items:
        if activity.starts_at and activity.ends_at:
            duration = offset(activity.ends_at) - offset(activity.starts_at)
        elif activity.duration_minutes:
            duration = activity.duration_minutes * minute
        else:
            return SearchResult("MISSING_DATA", [], f"Add a duration for {activity.title}.")
        fixed = activity.locked or bool(facts and activity.id in facts.preserve_activity_ids)
        preferences = by_preferences[activity.id]
        fixed |= any(preference.preserve for preference in preferences)
        changed_literals = []
        if duration <= 0:
            return SearchResult("MISSING_DATA", [], f"Add a positive duration for {activity.title}.")
        if fixed and (activity.starts_at is None or activity.ends_at is None or not activity.room_id):
            return SearchResult(
                "MISSING_DATA", [], f"{activity.title} is protected but has no complete existing placement. Schedule it or remove the protection."
            )
        start = model.new_int_var(0, horizon, f"start_{activity.id}")
        end = start + duration
        setup = activity.setup_minutes * minute
        teardown = activity.teardown_minutes * minute
        required_room_ids = {preference.room_id for preference in preferences if preference.room_id}
        if fixed and activity.room_id:
            required_room_ids.add(activity.room_id)
        exact_starts = {as_utc(preference.fixed_start) for preference in preferences if preference.fixed_start}
        exact_ends = {as_utc(preference.fixed_end) for preference in preferences if preference.fixed_end}
        if fixed and activity.starts_at:
            exact_starts.add(as_utc(activity.starts_at))
        earliest = max((as_utc(row.earliest_start) for row in preferences if row.earliest_start), default=None)
        latest = min((as_utc(row.latest_end) for row in preferences if row.latest_end), default=None)
        length = timedelta(seconds=duration)
        if any(len(choices) > 1 for choices in (exact_starts, exact_ends, required_room_ids)):
            return SearchResult("INFEASIBLE", [], f"{activity.title} has contradictory mandatory times or rooms. Review its saved and requested requirements.")
        exact_start = next(iter(exact_starts), None)
        exact_end = next(iter(exact_ends), None)
        if exact_end and exact_start is None:
            exact_start = exact_end - length
        if earliest and latest and earliest + length > latest or exact_start and (
            earliest and exact_start < earliest or latest and exact_start + length > latest or exact_end and exact_start + length != exact_end
        ):
            return SearchResult("INFEASIBLE", [], f"The mandatory time requirements for {activity.title} conflict with one another or with its {duration / 60:g}-minute duration.")
        if exact_start is None and earliest and latest and earliest + length == latest:
            exact_start = earliest
        if exact_start:
            fixed_times[activity.id] = (exact_start, exact_start + length, activity.title)
            booked_start = exact_start - timedelta(seconds=setup)
            booked_end = exact_start + length + timedelta(seconds=teardown)
            if booked_start < origin or booked_end > schedule_end:
                return SearchResult("INFEASIBLE", [],
                    f"The requested placement for {activity.title}, including setup and teardown, is outside event hours.")
            if required_room_ids and (room := by_resource.get(next(iter(required_room_ids)))):
                if (room.capacity or 0) < activity.expected_attendance:
                    return SearchResult("INFEASIBLE", [],
                        f"{room.name} seats {room.capacity or 0}. {activity.title} needs seating for {activity.expected_attendance}.")
                if missing := missing_capabilities(activity.required_capabilities, room.capabilities):
                    return SearchResult("INFEASIBLE", [],
                        f"{room.name} lacks these required features for {activity.title}: {', '.join(missing)}.")
                if not any(opens <= booked_start and booked_end <= closes and units for opens, closes, units in capacity[room.id]):
                    return SearchResult("INFEASIBLE", [], availability_message(room, activity.title, booked_start, booked_end, zone, capacity[room.id], closures))
            fixed_needs, issue = fixed_demands(activity, exact_start, duration, snapshot.activities[activity.id].resource_requirements, by_resource.values(), capacity, closures, zone)
            if issue:
                return SearchResult("INFEASIBLE", [], issue)
            fixed_resource_demands.extend(fixed_needs)
        else:
            _, issue = fixed_demands(activity, None, duration, snapshot.activities[activity.id].resource_requirements, by_resource.values(), capacity, closures, zone)
            if issue:
                return SearchResult("INFEASIBLE", [], issue)
        model.add(start - setup >= 0)
        model.add(end + teardown <= horizon)
        if fixed:
            model.add(start == offset(activity.starts_at))
        if facts and facts.type == "SPEAKER_DELAY" and facts.activity_id == activity.id:
            bound = speaker_delay_start(activity.starts_at, facts)
            if bound is None:
                return SearchResult(
                    "MISSING_DATA", [], "Set the original start time and confirm the delay."
                )
            delayed_start = offset(bound)
            if exact_start and offset(exact_start) < delayed_start:
                return SearchResult("INFEASIBLE", [],
                    f"{activity.title} is fixed at {exact_start.astimezone(zone):%H:%M}, before the delayed speaker can arrive.")
            model.add(start >= delayed_start)
        for preference in preferences:
            if preference.earliest_start:
                model.add(start >= offset(preference.earliest_start))
            if preference.latest_end:
                model.add(end <= offset(preference.latest_end))
            if preference.fixed_start:
                model.add(start == offset(preference.fixed_start))
            if preference.fixed_end:
                model.add(end == offset(preference.fixed_end))
        desired = activity.starts_at
        if desired:
            deviation = model.new_int_var(0, horizon + abs(offset(desired)), "deviation")
            model.add_abs_equality(deviation, start - offset(desired))
            changed = model.new_bool_var("start_changed")
            model.add(deviation == 0).only_enforce_if(changed.negated())
            model.add(deviation >= 1).only_enforce_if(changed)
            changed_literals.append(changed)
            objective.append(deviation * max(1, activity.priority) * time_cost)
            if limit > 1:
                delay = model.new_int_var(0, horizon + abs(offset(desired)), "delay")
                model.add_max_equality(delay, [0, start - offset(desired)])
                delay_objective.append(delay * time_cost)
        else:
            objective.append(start)
        for preference in preferences:
            if preference.preferred_start:
                preferred = offset(preference.preferred_start)
                deviation = model.new_int_var(
                    0, horizon + abs(preferred), "preferred_start_deviation"
                )
                model.add_abs_equality(deviation, start - preferred)
                objective.append(deviation * start_preference_cost)
        choices = {}
        placement_hints = []
        for room in rooms:
            if not room.capacity or room.capacity < activity.expected_attendance:
                continue
            if missing_capabilities(activity.required_capabilities, room.capabilities):
                continue
            if (fixed and room.id != activity.room_id) or any(
                preference.room_id and preference.room_id != room.id for preference in preferences
            ):
                continue
            selected = model.new_bool_var(f"room_{room.id}")
            choices[room.id] = selected
            gap = rules.minimum_room_gap_minutes * minute
            room_blocks[room.id].append(
                model.new_optional_fixed_size_interval_var(
                    start - setup,
                    duration + setup + teardown + gap,
                    selected,
                    f"occupied_{activity.id}",
                )
            )
            windows = restrict_window(room, start - setup, duration + setup + teardown, selected)
            if desired and windows:
                preferred = offset(desired) - setup
                nearest = min(
                    (max(opens, min(closes, preferred)) for opens, closes in windows),
                    key=lambda value: (abs(value - preferred), value),
                )
                minimum_shift = abs(nearest - preferred)
                # Availability can be disjoint. A tight lower bound prevents the search
                # from enumerating interior seconds while trying to improve disruption.
                if minimum_shift:
                    model.add(deviation >= minimum_shift).only_enforce_if(selected)
                placement_hints.append((
                    minimum_shift * max(1, activity.priority) * time_cost
                    + (room_cost if activity.room_id and activity.room_id != room.id else 0),
                    nearest + setup, room.id,
                ))
            if activity.room_id and activity.room_id != room.id:
                changed_literals.append(selected)
                objective.append(room_cost * selected)
                room_objective.append(room_cost * selected)
            if (activity.id, room.id) in room_preferences:
                objective.append(-60 * selected)
            if any(preference.preferred_room_id == room.id for preference in preferences):
                objective.append(-room_preference_cost * selected)
        if not choices:
            return SearchResult(
                "INFEASIBLE", [], f"No eligible room meets the requirements for {activity.title}."
            )
        model.add_exactly_one(choices.values())
        if placement_hints and not exact_start:
            _, suggested_start, suggested_room = min(placement_hints)
            model.add_hint(start, suggested_start)
            for room_id, selected in choices.items():
                model.add_hint(selected, room_id == suggested_room)
        assignment_choices = []
        chosen_resources = defaultdict(list)
        chosen_units = defaultdict(list)
        assignment_inputs = assignment_overrides.get(activity.id, activity.assignments)
        requirements = snapshot.activities[activity.id].resource_requirements
        for assignment in assignment_inputs:
            resource = by_resource.get(assignment.resource_id)
            if resource is None or resource.kind == ResourceKind.ROOM:
                return SearchResult(
                    "MISSING_DATA", [], f"{activity.title} has an invalid assignment."
                )
            variants = {}
            supplied_requirements = [rule for rule in requirements if matches_requirement(resource, rule)]
            source_roles = (resource.metadata_json or {}).get("roles", []) if resource.kind == ResourceKind.STAFF else []
            for replacement in by_resource.values():
                suggested = (activity.id, resource.id, replacement.id) in replacement_preferences
                if replacement.id != resource.id and (
                    fixed
                    or activity.id in assignment_overrides
                    or replacement.kind != resource.kind
                    or replacement.quantity < assignment.units
                    or (supplied_requirements and not any(matches_requirement(replacement, rule) for rule in supplied_requirements))
                    or (not assignment.role and source_roles
                        and not any(supports_role(replacement, role) for role in source_roles))
                    or (resource.kind == ResourceKind.EQUIPMENT and not resource.capabilities
                        and not assignment.required_capability and capability_key(resource.name) != capability_key(replacement.name))
                    or (not assignment.required_capability
                        and missing_capabilities(resource.capabilities, replacement.capabilities))
                ):
                    continue
                if (
                    assignment.required_capability
                    and missing_capabilities([assignment.required_capability], replacement.capabilities)
                ):
                    continue
                if not supports_role(replacement, assignment.role):
                    continue
                present = model.new_bool_var("assigned")
                variants[replacement.id] = present
                chosen_resources[replacement.id].append(present)
                chosen_units[replacement.id].append(assignment.units * present)
                uses_buffer = resource.kind == ResourceKind.EQUIPMENT
                occupied_start = start - setup if uses_buffer else start
                occupied_length = duration + setup + teardown if uses_buffer else duration
                interval = model.new_optional_fixed_size_interval_var(
                    occupied_start, occupied_length, present, f"assignment_{activity.id}"
                )
                assignment_blocks[replacement.id].append(interval)
                assignment_units[replacement.id].append(assignment.units)
                restrict_window(replacement, start, duration, present)
                if suggested and replacement.id != resource.id:
                    objective.append(-60 * present)
            if not variants:
                return SearchResult(
                    "INFEASIBLE",
                    [],
                    f"No eligible resource meets an assignment requirement for {activity.title}.",
                )
            model.add_exactly_one(variants.values())
            assignment_choices.append((assignment, variants))
        for literals in chosen_resources.values():
            model.add_at_most_one(literals)

        demands_by_resource = defaultdict(list)
        added_units = {}
        for requirement in requirements:
            eligible = [resource for resource in by_resource.values() if matches_requirement(resource, requirement)
                        and (not fixed or resource.id in chosen_units)]
            if not eligible:
                return SearchResult("INFEASIBLE", [], f"{activity.title} requires {requirement_label(requirement)}. Add an eligible resource or revise the requirement.")
            filled = []
            for resource in eligible:
                amount = model.new_int_var(0, requirement.units, "requirement_units")
                demands_by_resource[resource.id].append(amount)
                filled.append(amount)
            model.add(sum(filled) == requirement.units)
        for resource_id, demands in demands_by_resource.items():
            resource = by_resource[resource_id]
            maximum = 1 if resource.kind == ResourceKind.STAFF else resource.quantity
            if not fixed:
                present = model.new_bool_var("additional_resource")
                units = model.new_int_var(0, maximum, "additional_units")
                model.add(units == 0).only_enforce_if(present.negated())
                model.add(units >= 1).only_enforce_if(present)
                # Whenever adding units, existing assignments on this resource must also be
                # consumed by demand. A different alternative cannot be made from surplus.
                model.add(units + sum(chosen_units[resource_id]) == sum(demands)).only_enforce_if(present)
                occupied_start = start - setup if resource.kind == ResourceKind.EQUIPMENT else start
                occupied_length = duration + setup + teardown if resource.kind == ResourceKind.EQUIPMENT else duration
                assignment_blocks[resource_id].append(model.new_optional_fixed_size_interval_var(occupied_start, occupied_length, present, "additional_assignment"))
                assignment_units[resource_id].append(units)
                restrict_window(resource, start, duration, present)
                chosen_units[resource_id].append(units)
                added_units[resource_id] = (units, present)
                objective.append(units * max(1, resource_delta_cost))
            model.add(sum(demands) <= sum(chosen_units[resource_id]))

        original_units = {row.resource_id: row.units for row in activity.assignments}
        for resource_id in original_units.keys() | chosen_units.keys():
            max_units = max(1, original_units.get(resource_id, 0), by_resource[resource_id].quantity if resource_id in by_resource else 0)
            unit_delta = model.new_int_var(0, max_units, "resource_unit_delta")
            model.add_abs_equality(unit_delta, sum(chosen_units[resource_id]) - original_units.get(resource_id, 0))
            resource_changed = model.new_bool_var("resource_changed")
            model.add(unit_delta == 0).only_enforce_if(resource_changed.negated())
            model.add(unit_delta >= 1).only_enforce_if(resource_changed)
            changed_literals.append(resource_changed)
            objective.append(unit_delta * resource_delta_cost)
        if desired and activity.room_id and changed_literals:
            changed_activity = model.new_bool_var("activity_changed")
            model.add_max_equality(changed_activity, changed_literals)
            objective.append(changed_cost * changed_activity)
        variables[activity.id] = (start, end, duration, choices, assignment_choices, added_units)

    if issue := fixed_capacity_issue(fixed_resource_demands, zone):
        return SearchResult("INFEASIBLE", [], issue)

    for intervals in room_blocks.values():
        model.add_no_overlap(intervals)
    for resource_id, intervals in assignment_blocks.items():
        resource = by_resource[resource_id]
        if resource.kind == ResourceKind.STAFF:
            model.add_no_overlap(intervals)
        else:
            quantity = resource.quantity
            for opens, closes, units in capacity[resource_id]:
                if units < quantity:
                    opening, closing = offset(opens), offset(closes)
                    if opening < closing:
                        intervals.append(model.new_fixed_size_interval_var(opening, closing - opening, "equipment_unavailable"))
                        assignment_units[resource_id].append(quantity - units)
            model.add_cumulative(intervals, assignment_units[resource_id], quantity)
    dependencies = [*rules.dependencies, *(edge for item in items for edge in item.predecessors)]
    for edge in dependencies:
        if edge.predecessor_id in variables and edge.successor_id in variables:
            if edge.predecessor_id in fixed_times and edge.successor_id in fixed_times:
                _, ends_at, predecessor = fixed_times[edge.predecessor_id]
                starts_at, _, successor = fixed_times[edge.successor_id]
                required_start = ends_at + timedelta(minutes=edge.minimum_gap_minutes)
                if starts_at < required_start:
                    actual = (starts_at - ends_at).total_seconds() / minute
                    actual_gap = f"gap is {actual:g} minutes" if actual >= 0 else f"activities overlap by {-actual:g} minutes"
                    return SearchResult("INFEASIBLE", [],
                        f"The {actual_gap} between {predecessor} and {successor}. "
                        f"The required minimum is {edge.minimum_gap_minutes} minutes. "
                        f"{successor} cannot start before {required_start.astimezone(zone):%d %b %Y %H:%M}.")
            model.add(
                variables[edge.successor_id][0]
                >= variables[edge.predecessor_id][1] + edge.minimum_gap_minutes * minute
            )
    for first, second in non_overlapping_pairs(rules, variables):
        first_start, first_end = variables[first][:2]
        second_start, second_end = variables[second][:2]
        order = model.new_bool_var("activity_order")
        model.add(first_end <= second_start).only_enforce_if(order)
        model.add(second_end <= first_start).only_enforce_if(order.negated())
    solutions = []
    strategies = [[], delay_objective, room_objective]
    for attempt in range(limit):
        priority = strategies[attempt % len(strategies)]
        model.minimize(sum(objective) + 8 * sum(priority))
        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = time_limit
        solver.parameters.num_search_workers = 1
        solver.parameters.random_seed = seed
        status = solver.solve(model)
        if status not in {cp_model.OPTIMAL, cp_model.FEASIBLE}:
            if solutions:
                break
            return SearchResult(
                "INFEASIBLE" if status == cp_model.INFEASIBLE else "SEARCH_LIMIT",
                [],
                "No feasible placement was found for the combined requirements. Review hard rules, resource windows and locked activities. The solver did not isolate a single conflicting requirement."
                if status == cp_model.INFEASIBLE
                else "The search stopped before proving feasibility.",
            )
        changes = []
        exclusion = []
        for activity in items:
            start, _, duration, choices, assignment_choices, added_units = variables[activity.id]
            room_id = next(
                key for key, assigned in choices.items() if solver.boolean_value(assigned)
            )
            seconds = solver.value(start)
            starts_at = origin + timedelta(seconds=seconds)
            ends_at = starts_at + timedelta(seconds=duration)
            assignments = {}
            assignment_changed = activity.id in assignment_overrides
            for assignment, variants in assignment_choices:
                resource_id = next(
                    key for key, assigned in variants.items() if solver.boolean_value(assigned)
                )
                assignment_changed |= resource_id != assignment.resource_id
                assignments[resource_id] = AssignmentInput(
                        resource_id=resource_id,
                        units=assignment.units,
                        role=assignment.role,
                        required_capability=assignment.required_capability,
                )
            for resource_id, (units, _) in added_units.items():
                additional = solver.value(units)
                if additional:
                    existing = assignments.get(resource_id)
                    assignments[resource_id] = (existing.model_copy(update={"units": existing.units + additional})
                                                if existing else AssignmentInput(resource_id=resource_id, units=additional))
                    assignment_changed = True
            if (
                assignment_changed
                or activity.starts_at is None
                or starts_at != as_utc(activity.starts_at)
                or activity.ends_at is None
                or ends_at != as_utc(activity.ends_at)
                or room_id != activity.room_id
            ):
                changes.append(
                    ActivityChange(
                        activity_id=activity.id,
                        starts_at=starts_at,
                        ends_at=ends_at,
                        room_id=room_id,
                        **({"assignments": list(assignments.values())} if assignment_changed else {}),
                    )
                )
            moved = model.new_bool_var("different_start")
            distance = model.new_int_var(0, horizon, "start_difference")
            model.add_abs_equality(distance, start - seconds)
            model.add(distance >= 1800).only_enforce_if(moved)
            model.add(distance <= 1799).only_enforce_if(moved.negated())
            exclusion.extend([moved, choices[room_id].negated()])
        proposed, preflight = constraints.apply_changes(
            replace(snapshot, closures=closures), changes
        )
        if (
            constraints.validate_snapshot(proposed, preflight).feasible
            and not unnecessary_assignments(snapshot, proposed, assignment_overrides)
            and follows_planning_intent(event, changes, intent)
            and (
                facts is None or validate_incident_restrictions(event, facts, changes, constraints)
            )
        ):
            solutions.append(changes)
            if facts and facts.unavailability and not changes:
                break
        model.add_bool_or(exclusion)
    measures = ("changed_activities", "total_delay_minutes", "total_advance_minutes", "room_moves",
                "staff_reassignments", "equipment_reassignments")
    distinct = {}
    for changes in solutions:
        impact = impact_for_diff(canonical_diff(event, changes), event, impact_weights)
        profile = tuple(impact[name] for name in measures)
        distinct.setdefault(profile, changes)
    solutions = [
        changes for profile, changes in distinct.items()
        if not any(other != profile and all(left <= right for left, right in zip(other, profile, strict=True))
                   for other in distinct)
    ]
    return (
        SearchResult("FEASIBLE", solutions)
        if solutions
        else SearchResult(
            "SEARCH_LIMIT", [], "No candidate passed independent validation in the search budget."
        )
    )
