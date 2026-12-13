from __future__ import annotations

from datetime import timedelta

from ortools.sat.python import cp_model

from app.models import Event, ResourceKind
from app.schemas import ActivityChange, CandidatePlan, IncidentInterpretation
from app.services.constraints import ConstraintService, as_utc, intervals_overlap


class ScheduleOptimizer:
    """Bounded CP-SAT search that proposes candidates; the validator remains authoritative."""

    def __init__(self, constraint_service: ConstraintService) -> None:
        self.constraint_service = constraint_service

    def generate_candidates(
        self, event: Event, interpretation: IncidentInterpretation, limit: int = 6
    ) -> list[CandidatePlan]:
        if not interpretation.activity_id or not interpretation.delay_minutes:
            return []
        activity = next(
            (item for item in event.activities if item.id == interpretation.activity_id), None
        )
        if activity is None or activity.locked:
            return []
        rooms = [
            room
            for room in event.resources
            if room.kind == ResourceKind.ROOM
            and room.is_active
            and (room.capacity is None or room.capacity >= activity.expected_attendance)
            and set(activity.required_capabilities or []).issubset(set(room.capabilities or []))
        ]
        if not rooms:
            return []
        event_start = as_utc(event.starts_at)
        earliest = as_utc(activity.starts_at) + timedelta(minutes=interpretation.delay_minutes)
        duration_minutes = int(
            (as_utc(activity.ends_at) - as_utc(activity.starts_at)).total_seconds() // 60
        )
        latest_start = as_utc(event.ends_at) - timedelta(minutes=duration_minutes)
        allowed: list[tuple[int, int]] = []
        current = earliest
        while current <= latest_start and len(allowed) < 240:
            end = current + timedelta(minutes=duration_minutes)
            for room_index, room in enumerate(rooms):
                blocked = False
                for other in event.activities:
                    if other.id == activity.id or other.room_id != room.id:
                        continue
                    proposed_start = current - timedelta(minutes=activity.setup_minutes)
                    proposed_end = end + timedelta(minutes=activity.teardown_minutes)
                    other_start = as_utc(other.starts_at) - timedelta(minutes=other.setup_minutes)
                    other_end = as_utc(other.ends_at) + timedelta(minutes=other.teardown_minutes)
                    if intervals_overlap(proposed_start, proposed_end, other_start, other_end):
                        blocked = True
                        break
                if not blocked:
                    minute = int((current - event_start).total_seconds() // 60)
                    allowed.append((minute, room_index))
            current += timedelta(minutes=15)
        if not allowed:
            return []

        model = cp_model.CpModel()
        start_var = model.new_int_var(
            min(item[0] for item in allowed), max(item[0] for item in allowed), "start_minute"
        )
        room_var = model.new_int_var(0, len(rooms) - 1, "room_index")
        model.add_allowed_assignments([start_var, room_var], allowed)
        original_start_minute = int(
            (as_utc(activity.starts_at) - event_start).total_seconds() // 60
        )
        original_room_index = next(
            (index for index, room in enumerate(rooms) if room.id == activity.room_id), 0
        )
        delay_var = model.new_int_var(0, 7 * 24 * 60, "delay")
        model.add(delay_var == start_var - original_start_minute)
        room_moved = model.new_bool_var("room_moved")
        model.add(room_var != original_room_index).only_enforce_if(room_moved)
        model.add(room_var == original_room_index).only_enforce_if(room_moved.negated())
        model.minimize(delay_var * 30 + room_moved * 2000)

        results: list[CandidatePlan] = []
        for _ in range(min(limit, len(allowed))):
            solver = cp_model.CpSolver()
            solver.parameters.max_time_in_seconds = 0.35
            solver.parameters.num_search_workers = 1
            solver.parameters.random_seed = 23
            status = solver.solve(model)
            if status not in (cp_model.FEASIBLE, cp_model.OPTIMAL):
                break
            start_minute = solver.value(start_var)
            room_index = solver.value(room_var)
            proposed_start = event_start + timedelta(minutes=start_minute)
            proposed_end = proposed_start + timedelta(minutes=duration_minutes)
            room = rooms[room_index]
            change = ActivityChange(
                activity_id=activity.id,
                starts_at=proposed_start,
                ends_at=proposed_end,
                room_id=room.id,
            )
            validation = self.constraint_service.validate_event(event, [change])
            if validation.feasible:
                results.append(
                    CandidatePlan(
                        title=(
                            f"Move to {room.name}"
                            if room.id != activity.room_id
                            else f"Shift {activity.title} later"
                        ),
                        rationale=(
                            "CP-SAT found a capacity-compatible room and time; the complete "
                            "candidate then passed deterministic C1-C5 validation."
                        ),
                        changes=[change],
                    )
                )
            model.add_forbidden_assignments([start_var, room_var], [(start_minute, room_index)])
        return results
