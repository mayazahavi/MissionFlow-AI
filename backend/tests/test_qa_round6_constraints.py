from datetime import datetime, timedelta

import pytest

from app.models import Activity, ActivityDependency, Assignment, Event, Resource, ResourceKind
from app.schemas import ActivityChange, CrossActivityRules
from app.services.constraints import ConstraintService, unnecessary_assignments


def local(clock):
    return datetime.fromisoformat(f"2027-05-20T{clock}:00+03:00")


@pytest.fixture
def operations(db_session, event_id):
    owner = db_session.get(Event, event_id).created_by_id
    event = Event(
        name="QA6 Operations",
        slug="qa6-operations-contract",
        created_by_id=owner,
        timezone="Asia/Jerusalem",
        starts_at=local("09:00"),
        ends_at=local("17:00"),
    )
    db_session.add(event)
    resources = [
        Resource(
            event=event,
            code="ROOM-A",
            name="Room A",
            kind=ResourceKind.ROOM,
            capacity=100,
            capabilities=["projector", "Wi-Fi"],
        ),
        Resource(
            event=event,
            code="ROOM-B",
            name="Room B",
            kind=ResourceKind.ROOM,
            capacity=80,
            capabilities=["projector", "Wi-Fi"],
        ),
        *(
            Resource(
                event=event,
                code=f"AV-{suffix}",
                name=f"Technician {suffix}",
                kind=ResourceKind.STAFF,
                metadata_json={"roles": ["AV technician"]},
            )
            for suffix in ("A", "B")
        ),
        Resource(
            event=event,
            code="COORD",
            name="Coordinator",
            kind=ResourceKind.STAFF,
            metadata_json={"roles": ["coordinator"]},
        ),
        Resource(
            event=event,
            code="PROJ",
            name="Portable Projector",
            kind=ResourceKind.EQUIPMENT,
            quantity=2,
            capabilities=["Portable Projector"],
        ),
    ]
    db_session.add_all(resources)
    db_session.flush()
    room_a, room_b, tech_a, tech_b, _, equipment = resources
    sessions = []
    for title, room, staff in (
        ("Alpha", room_a, tech_a),
        ("Beta", room_b, tech_b),
        ("Gamma", room_a, None),
    ):
        activity = Activity(
            event=event,
            code=title.upper(),
            title=title,
            room_id=room.id,
            starts_at=local("10:00" if staff else "11:15"),
            ends_at=local("11:00" if staff else "11:45"),
            duration_minutes=60 if staff else 30,
            expected_attendance=50 if staff else 40,
            required_capabilities=["projector"] if staff else [],
        )
        if staff:
            activity.resource_requirements = [
                {"kind": "STAFF", "role": "AV technician", "units": 1},
                {"kind": "EQUIPMENT", "capability": "Portable Projector", "units": 1},
            ]
            activity.assignments = [
                Assignment(resource_id=staff.id, role="AV technician", units=1),
                Assignment(
                    resource_id=equipment.id, required_capability="Portable Projector", units=1
                ),
            ]
        db_session.add(activity)
        sessions.append(activity)
    db_session.flush()
    alpha, _, gamma = sessions
    gamma.predecessors = [
        ActivityDependency(event_id=event.id, predecessor=alpha, minimum_gap_minutes=15)
    ]
    db_session.commit()
    return event, resources, sessions


@pytest.mark.parametrize(
    ("variant", "code", "rule"),
    [
        ("exact-room-capacity", None, None),
        ("undersized-room", "ROOM_CAPACITY", "C4"),
        ("missing-feature", "MISSING_CAPABILITY", "C3"),
        ("wrong-staff-role", "REQUIRED_ROLE_MISSING", "C2"),
        ("insufficient-inventory", "EQUIPMENT_CAPACITY", "C3"),
        ("available-ends-exactly", None, None),
        ("available-ends-one-minute-early", "ROOM_UNAVAILABLE", "C1"),
        ("dependency-exact", None, None),
        ("dependency-one-minute-short", "DEPENDENCY_ORDER", "C5"),
    ],
    ids=[
        "capacity-50",
        "capacity-49",
        "missing-feature",
        "wrong-role",
        "equipment-over-capacity",
        "availability-exact",
        "availability-short",
        "dependency-exact",
        "dependency-short",
    ],
)
def test_r6_012b_operations_semantic_boundaries(
    client,
    manager_headers,
    db_session,
    operations,
    variant,
    code,
    rule,
):
    event, resources, sessions = operations
    room_a, room_b, _, _, coordinator, equipment = resources
    alpha, _, gamma = sessions
    root = f"/api/v1/events/{event.id}"

    def get(part):
        response = client.get(f"{root}/{part}", headers=manager_headers)
        assert response.status_code == 200
        return response.json()

    assert get("snapshot")["validation"]["feasible"]
    if variant in {"exact-room-capacity", "undersized-room"}:
        room_a.capacity = 50 if variant == "exact-room-capacity" else 49
    elif variant == "missing-feature":
        room_a.capabilities = ["Wi-Fi"]
    elif variant == "wrong-staff-role":
        next(row for row in alpha.assignments if row.role).resource_id = coordinator.id
    elif variant == "insufficient-inventory":
        equipment.quantity = 1
    elif variant.startswith("available-"):
        end = "11:00" if variant == "available-ends-exactly" else "10:59"
        room_a.availability = [
            {"start": local("09:00").isoformat(), "end": local(end).isoformat()},
            {"start": local("13:00").isoformat(), "end": local("17:00").isoformat()},
        ]
        gamma.room_id = room_b.id
    elif variant == "dependency-one-minute-short":
        gamma.starts_at -= timedelta(minutes=1)
        gamma.ends_at -= timedelta(minutes=1)
    db_session.commit()
    audit = get("history")
    validation = client.post(f"{root}/activities/validate", headers=manager_headers)
    assert validation.status_code == 200
    result = validation.json()
    assert result["feasible"] is (code is None)
    if code:
        found = next(violation for violation in result["violations"] if violation["code"] == code)
        assert found["rule_id"] == rule and alpha.id in found["activity_ids"]
        assert get("snapshot")["event"]["status"] == "DRAFT"
    assert get("history") == audit


def test_r6_012b_optional_staff_cannot_be_added_to_a_verified_candidate(db_session, operations):
    event, resources, sessions = operations
    coordinator, beta = resources[-2], sessions[1]
    constraints = ConstraintService()
    approved = constraints.snapshot(event)
    beta.assignments.append(Assignment(resource_id=coordinator.id, units=1))
    db_session.flush()
    with_extra = constraints.snapshot(event)
    assert not unnecessary_assignments(approved, approved)
    assert unnecessary_assignments(approved, with_extra)


@pytest.mark.parametrize("minimum", [0, 10, 15, 20])
def test_r6_012a_room_adjacency_and_dependency_gap_are_half_open(operations, minimum):
    event, _, (alpha, _, gamma) = operations
    gamma.predecessors[0].minimum_gap_minutes = minimum
    alpha_end = local("11:00")
    boundary = alpha_end + timedelta(minutes=minimum)
    validator = ConstraintService()

    for start in (boundary, boundary - timedelta(minutes=1)):
        result = validator.validate_event(
            event,
            [
                ActivityChange(
                    activity_id=gamma.id,
                    starts_at=start,
                    ends_at=start + timedelta(minutes=30),
                )
            ],
        )
        expected_legal = (start - alpha_end).total_seconds() >= minimum * 60
        assert result.feasible is expected_legal
        if not expected_legal:
            found = {row.code for row in result.violations}
            assert "DEPENDENCY_ORDER" in found
            assert ("ROOM_OVERLAP" in found) is (start < alpha_end)


@pytest.mark.parametrize(
    ("case", "code"),
    [
        ("exclusive", "ACTIVITY_OVERLAP"),
        ("non-overlap", "ACTIVITY_OVERLAP"),
        ("fixed", "REQUIRED_ACTIVITY_TIME"),
        ("outside", "OUTSIDE_EVENT"),
        ("locked", "LOCKED_ACTIVITY"),
        ("preferred", None),
    ],
)
def test_r6_012a_hard_and_soft_schedule_rules_are_distinct(operations, case, code):
    event, _, (alpha, beta, gamma) = operations
    expected_slot = local("11:15")
    candidate = local("11:20")
    payload = {}
    if case == "exclusive":
        payload = {"exclusive_activity_ids": [alpha.id]}
    elif case == "non-overlap":
        payload = {"non_overlap": [{"activity_id": alpha.id, "other_activity_id": beta.id}]}
    elif case == "fixed":
        payload = {"constraints": [{"activity_id": gamma.id, "fixed_start": expected_slot}]}
    elif case == "preferred":
        payload = {"constraints": [{"activity_id": gamma.id, "preferred_start": expected_slot}]}
    elif case == "outside":
        candidate = local("16:31")
        assert candidate + timedelta(minutes=30) > local("17:00")
    elif case == "locked":
        gamma.locked = True
    event.planning_rules = CrossActivityRules.model_validate(payload).model_dump(mode="json")
    changes = [
        ActivityChange(
            activity_id=gamma.id,
            starts_at=candidate,
            ends_at=candidate + timedelta(minutes=30),
        )
    ]
    verdict = ConstraintService().validate_event(event, changes)
    assert verdict.feasible is (code is None)
    if code:
        affected = next(row for row in verdict.violations if row.code == code)
        expected_activities = (
            {alpha.id, beta.id} if case in {"exclusive", "non-overlap"} else {gamma.id}
        )
        assert set(affected.activity_ids) == expected_activities
