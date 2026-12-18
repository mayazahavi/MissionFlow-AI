import json
from datetime import UTC, datetime, timedelta
from math import ceil
from time import perf_counter, process_time

import pytest
from ortools.sat.python import cp_model
from sqlalchemy import event as sqlalchemy_event

from app.ai.contracts import LogisticsStrategies, PlanningIntent, Unavailability
from app.models import (
    Activity,
    ActivityDependency,
    ActivityStatus,
    Assignment,
    Event,
    Resource,
    ResourceKind,
)
from app.scripts.seed import seed_id
from app.services.constraints import ConstraintService
from app.services.events import load_event
from app.services.schedule_solver import solve_schedule
from tests.test_operational_continuity import make_event
from tests.test_qa_round4_simulations import authoritative_state, run_scenario
from tests.test_qa_round5_screens import independent_sessions


def scale_fixture(db, count, complex_requirements):
    start = datetime(2027, 5, 20, 9, tzinfo=UTC)
    count_rooms = 5 if count == 25 else 10
    baseline = load_event(db, seed_id("event:nova"))
    event = Event(
        name="QA6 Validator Scale",
        slug="qa6-validator-scale",
        timezone="UTC",
        starts_at=start,
        ends_at=start + timedelta(hours=8),
        created_by_id=baseline.created_by_id,
    )
    db.add(event)
    rooms = [
        Resource(
            event=event,
            name=f"Room {index}",
            code=f"ROOM-{index}",
            kind=ResourceKind.ROOM,
            capacity=100,
            capabilities=["projector"],
        )
        for index in range(count_rooms)
    ]
    db.add_all(rooms)
    technicians = []
    equipment = None
    if complex_requirements:
        technicians = [
            Resource(
                event=event,
                name=f"AV Technician {index}",
                code=f"AV-{index}",
                kind=ResourceKind.STAFF,
                metadata_json={"roles": ["AV technician"]},
            )
            for index in range(count_rooms)
        ]
        equipment = Resource(
            event=event,
            name="Projector Stock",
            code="PROJECTORS",
            kind=ResourceKind.EQUIPMENT,
            quantity=count_rooms,
            capabilities=["portable projector"],
        )
        db.add_all([*technicians, equipment])
    db.flush()
    rows = []
    for index in range(count):
        lane, minute = index % count_rooms, (index // count_rooms) * 30
        slot = start + timedelta(minutes=minute)
        activity = Activity(
            event=event,
            title=f"Scale activity {index}",
            code=f"S-{index}",
            room_id=rooms[lane].id,
            starts_at=slot,
            ends_at=slot + timedelta(minutes=30),
            duration_minutes=30,
            expected_attendance=50,
            required_capabilities=["projector"],
            locked=complex_requirements and index % 10 == 1,
        )
        db.add(activity)
        if equipment is not None:
            activity.resource_requirements = [
                {"kind": "STAFF", "role": "AV technician", "units": 1},
                {"kind": "EQUIPMENT", "capability": "portable projector", "units": 1},
            ]
            activity.assignments = [
                Assignment(resource_id=technicians[lane].id, role="AV technician", units=1),
                Assignment(
                    resource_id=equipment.id, required_capability="portable projector", units=1
                ),
            ]
            if index >= count_rooms:
                activity.predecessors = [
                    ActivityDependency(event_id=event.id, predecessor=rows[index - count_rooms])
                ]
        rows.append(activity)
    db.flush()
    assert len({(row.room_id, row.starts_at) for row in rows}) == count
    return event, rows, count_rooms


def nearest_rank(samples, fraction):
    return sorted(samples)[ceil(fraction * len(samples)) - 1]


@pytest.mark.parametrize("count,target", [(50, 2), (100, 4)])
@pytest.mark.parametrize("complex_requirements", [False, True], ids=["simple", "complex"])
@pytest.mark.parametrize("legal", [True, False], ids=["valid", "overlap"])
def test_r6_014b_validator_scales_with_legal_and_invalid_plans(
    db_session,
    count,
    target,
    complex_requirements,
    legal,
    record_property,
):
    event, rows, count_rooms = scale_fixture(db_session, count, complex_requirements)
    event_id = event.id
    validator = ConstraintService()
    assert validator.validate_event(event).feasible
    if not legal:
        rows[count_rooms].starts_at = rows[0].starts_at
        rows[count_rooms].ends_at = rows[0].ends_at
        db_session.flush()
    engine = db_session.get_bind()
    query_count = 0

    def count_query(*_):
        nonlocal query_count
        query_count += 1

    sqlalchemy_event.listen(engine, "before_cursor_execute", count_query)
    try:
        for temperature in ("warm", "cold"):
            wall_samples, validation_samples, sql_samples = [], [], []
            cpu_start = process_time()
            for _ in range(30):
                before_query = query_count
                start = perf_counter()
                if temperature == "cold":
                    db_session.expire_all()
                    event = load_event(db_session, event_id)
                validation_start = perf_counter()
                report = validator.validate_event(event)
                now = perf_counter()
                wall_samples.append(now - start)
                validation_samples.append(now - validation_start)
                sql_samples.append(query_count - before_query)
                assert report.feasible is legal
                if not legal:
                    assert any(item.code == "ROOM_OVERLAP" for item in report.violations)
            measurement = {
                "samples_seconds": wall_samples,
                "validator_seconds": validation_samples,
                "sql_counts": sql_samples,
                "cpu_seconds": process_time() - cpu_start,
                "p50_seconds": nearest_rank(wall_samples, 0.5),
                "p95_seconds": nearest_rank(wall_samples, 0.95),
                "p99_seconds": nearest_rank(wall_samples, 0.99),
                "max_seconds": max(wall_samples),
            }
            record_property(f"scale_{temperature}", json.dumps(measurement))
            assert measurement["p95_seconds"] <= target
    finally:
        sqlalchemy_event.remove(engine, "before_cursor_execute", count_query)


@pytest.mark.parametrize("count", [25, 50, 100])
@pytest.mark.parametrize("complex_requirements", [False, True], ids=["simple", "complex"])
def test_r6_016a_seeded_solver_never_returns_an_invalid_alternative(
    db_session,
    count,
    complex_requirements,
    record_property,
):
    event, rows, _ = scale_fixture(db_session, count, complex_requirements)
    validator = ConstraintService()
    assert validator.validate_event(event).feasible
    if not complex_requirements:
        for row in rows:
            row.starts_at = row.ends_at = row.room_id = None
    baseline = validator.snapshot(event)
    observations = []
    for seed in range(23, 33):
        start = perf_counter()
        result = solve_schedule(
            event, PlanningIntent(), LogisticsStrategies(), seed=seed, time_limit=1.5
        )
        solver_seconds = perf_counter() - start
        if result.status == "FEASIBLE":
            assert result.solutions
            for solution in result.solutions:
                plan, errors = validator.apply_changes(baseline, solution)
                assert validator.validate_snapshot(plan, errors).feasible
                for activity in plan.activities.values():
                    assert activity.ends_at - activity.starts_at == timedelta(minutes=30)
                    assert event.starts_at <= activity.starts_at < activity.ends_at <= event.ends_at
        else:
            assert result.status == "SEARCH_LIMIT" and not result.solutions
        if count == 25 and not complex_requirements:
            assert result.status == "FEASIBLE"
        observations.append(
            {
                "seed": seed,
                "workers": 1,
                "budget_seconds": 1.5,
                "status": result.status,
                "solutions": len(result.solutions),
                "solver_pipeline_seconds": solver_seconds,
                "verified_seconds": perf_counter() - start,
            }
        )
    record_property("solver_observations", json.dumps(observations))
    assert validator.snapshot(event) == baseline


@pytest.mark.parametrize("cap", ["activities", "rooms", "days"])
def test_r6_016b_solver_bounds_are_inclusive_and_have_typed_cutoff(
    db_session,
    cap,
    client,
    manager_headers,
    monkeypatch,
):
    event, _, _ = scale_fixture(db_session, 100 if cap == "activities" else 25, False)
    if cap == "activities":
        event.activities.append(
            Activity(
                code="CANCELLED-ROW",
                title="Cancelled session",
                duration_minutes=10,
                expected_attendance=1,
                status=ActivityStatus.CANCELLED,
            )
        )
    if cap == "rooms":
        event.resources.extend(
            Resource(
                code=f"LIMIT-{index}",
                name=f"Limit room {index}",
                kind=ResourceKind.ROOM,
                capacity=100,
                capabilities=["projector"],
                is_active=True,
            )
            for index in range(45)
        )
        db_session.flush()
    if cap == "days":
        event.ends_at = event.starts_at + timedelta(days=31)
    db_session.commit()
    allowed = solve_schedule(event, PlanningIntent(), LogisticsStrategies())
    assert allowed.status in {"FEASIBLE", "SEARCH_LIMIT"}
    assert "up to 31 days" not in (allowed.reason or "")
    if cap == "rooms":
        event.resources.append(
            Resource(
                code="EXTRA-ROOM",
                name="Extra room",
                kind=ResourceKind.ROOM,
                capacity=100,
                is_active=True,
            )
        )
    if cap == "activities":
        event.activities.append(
            Activity(
                code="EXTRA",
                title="Extra activity",
                duration_minutes=10,
                expected_attendance=1,
            )
        )
    if cap == "days":
        event.ends_at += timedelta(microseconds=1)
    db_session.commit()
    limited = solve_schedule(event, PlanningIntent(), LogisticsStrategies())
    assert limited.status == "SEARCH_LIMIT"
    assert not limited.solutions
    assert "up to 31 days" in limited.reason

    def unexpected_dispatch(*_args, **_kwargs):
        pytest.fail("An oversized schedule reached a provider role or the solver")

    monkeypatch.setattr("app.ai.orchestrator.PlanningAgent.run", unexpected_dispatch)
    monkeypatch.setattr("app.ai.orchestrator.LogisticsAgent.run", unexpected_dispatch)
    monkeypatch.setattr("app.ai.orchestrator.solve_schedule", unexpected_dispatch)
    root = f"/api/v1/events/{event.id}"
    before = (
        client.get(f"{root}/snapshot", headers=manager_headers).json(),
        client.get(f"{root}/history", headers=manager_headers).json(),
    )
    response = client.post(
        f"{root}/schedule/plan",
        json={"text": "Plan the existing event."},
        headers={**manager_headers, "If-Match": str(event.version)},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "SEARCH_LIMIT"
    assert response.json()["reason"] == limited.reason
    assert response.json()["proposals"] == []
    assert before == (
        client.get(f"{root}/snapshot", headers=manager_headers).json(),
        client.get(f"{root}/history", headers=manager_headers).json(),
    )


def test_r6_016c_locked_outage_is_infeasible_but_no_search_budget_is_unknown(db_session):
    event, rows, _ = scale_fixture(db_session, 25, False)
    short = solve_schedule(event, PlanningIntent(), LogisticsStrategies(), time_limit=0)
    assert short.status == "SEARCH_LIMIT"
    assert not short.solutions
    rows[0].locked = True
    closure = Unavailability(
        resource_id=rows[0].room_id,
        starts_at=event.starts_at,
        ends_at=event.ends_at,
    )
    impossible = solve_schedule(event, PlanningIntent(), LogisticsStrategies(), closures=(closure,))
    assert impossible.status == "INFEASIBLE"
    assert not impossible.solutions


def test_r6_016c_a_verified_incumbent_does_not_claim_an_optimality_proof(
    db_session,
    monkeypatch,
    record_property,
):
    event, rows, _ = scale_fixture(db_session, 25, False)
    for row in rows:
        row.starts_at = row.ends_at = row.room_id = None
    statuses = []
    solve = cp_model.CpSolver.solve

    def first_incumbent(solver, *args, **kwargs):
        solver.parameters.stop_after_first_solution = True
        status = solve(solver, *args, **kwargs)
        statuses.append(solver.status_name(status))
        return status

    monkeypatch.setattr(cp_model.CpSolver, "solve", first_incumbent)
    validator = ConstraintService()
    baseline = validator.snapshot(event)
    result = solve_schedule(event, PlanningIntent(), LogisticsStrategies(), limit=1)
    record_property("cp_sat_status", statuses[0])
    assert statuses == ["FEASIBLE"]
    assert result.status == "FEASIBLE" and len(result.solutions) == 1
    plan, errors = validator.apply_changes(baseline, result.solutions[0])
    assert validator.validate_snapshot(plan, errors).feasible
    assert validator.snapshot(event) == baseline


def test_r6_012d_ranked_scale_outage_options_have_distinct_independent_metrics(
    client,
    manager_headers,
    db_session,
):
    event, rows, _ = scale_fixture(db_session, 25, False)
    db_session.commit()
    root = f"/api/v1/events/{event.id}"
    baseline = authoritative_state(client, root, manager_headers)
    constraint_service = ConstraintService()
    closure = Unavailability(
        resource_id=rows[0].room_id,
        starts_at=event.starts_at + timedelta(hours=1),
        ends_at=event.starts_at + timedelta(hours=2),
    )
    response = run_scenario(
        client,
        root,
        manager_headers,
        event.version,
        {
            "unavailability": [closure.model_dump(mode="json")],
        },
    )
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["search_status"] == "FEASIBLE"
    options = data["alternatives"]
    observed = data["alternative_impacts"]
    assert 1 <= len(options) <= 3
    assert len({json.dumps(item, sort_keys=True) for item in options}) == len(options)
    assert [item["disruption_score"] for item in observed] == sorted(
        item["disruption_score"] for item in observed
    )
    # Start from the independently known half-open placement intervals in the fixture.
    for diff, metrics in zip(options, observed, strict=True):
        placements = {row.id: (row.room_id, row.starts_at, row.ends_at) for row in rows}
        delays = advances = moves = 0
        for item in diff:
            activity_id = item["activity_id"]
            room, start, end = placements[activity_id]
            fields = item["fields"]
            if "starts_at" in fields:
                changed = datetime.fromisoformat(fields["starts_at"]["after"])
                delta = (changed - start).total_seconds() / 60
                delays += max(0, delta)
                advances += max(0, -delta)
                start = changed
            if "ends_at" in fields:
                end = datetime.fromisoformat(fields["ends_at"]["after"])
            if "room_id" in fields:
                room = fields["room_id"]["after"]
                moves += 1
            placements[activity_id] = room, start, end
        assert metrics["total_delay_minutes"] == pytest.approx(delays, abs=0.01)
        assert metrics["total_advance_minutes"] == pytest.approx(advances, abs=0.01)
        assert metrics["absolute_shift_minutes"] == pytest.approx(delays + advances, abs=0.01)
        assert metrics["room_moves"] == moves
        assert metrics["changed_activities"] == len(diff)
        for room, start, end in placements.values():
            assert event.starts_at <= start < end <= event.ends_at
            assert end - start == timedelta(minutes=30)
            if room == closure.resource_id:
                assert end <= closure.starts_at or start >= closure.ends_at
        for key, (room, start, end) in placements.items():
            assert not any(
                other != key and other_room == room and start < other_end and other_start < end
                for other, (other_room, other_start, other_end) in placements.items()
            )
    assert constraint_service.validate_event(event).feasible
    assert authoritative_state(client, root, manager_headers) == baseline


def test_r6_012d_room_capacity_update_invalidates_reviewed_schedule(
    client,
    manager_headers,
    db_session,
):
    root, _, rooms, _ = make_event(client, manager_headers)
    with independent_sessions(db_session) as isolated:
        preview = isolated.post(
            f"{root}/schedule/plan",
            headers={**manager_headers, "If-Match": "1"},
            json={"text": "Schedule the workshops automatically."},
        )
        assert preview.status_code == 200 and preview.json()["proposals"]
        proposal = preview.json()["proposals"][0]
        changed = isolated.patch(
            f"{root}/resources/{rooms['MAIN']}",
            headers={**manager_headers, "If-Match": "1"},
            json={"name": "Main Hall", "code": "MAIN", "kind": "ROOM", "capacity": 49},
        )
        assert changed.status_code == 200, changed.text
        before = authoritative_state(isolated, root, manager_headers)
        accepted = isolated.post(
            f"/api/v1/schedule-proposals/{proposal['id']}/approve",
            headers=manager_headers,
            json={"base_version": 1},
        )
        assert accepted.status_code == 409
        assert authoritative_state(isolated, root, manager_headers) == before
