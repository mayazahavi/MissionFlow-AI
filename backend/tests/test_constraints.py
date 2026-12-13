from __future__ import annotations

from datetime import timedelta

from sqlalchemy.orm import Session

from app.models import Assignment, Resource, ResourceKind
from app.schemas import ActivityChange
from app.scripts.seed import seed_id
from app.services.constraints import ConstraintService, as_utc
from app.services.events import load_event


def test_seed_fixture_satisfies_all_hard_constraints(db_session: Session) -> None:
    event = load_event(db_session, seed_id("event:nova"))
    result = ConstraintService().validate_event(event)
    assert result.feasible
    assert result.violations == []


def test_room_overlap_includes_buffers(db_session: Session) -> None:
    event = load_event(db_session, seed_id("event:nova"))
    keynote = next(item for item in event.activities if item.code == "ACT-103")
    roundtable = next(item for item in event.activities if item.code == "ACT-111")
    change = ActivityChange(
        activity_id=roundtable.id,
        starts_at=as_utc(keynote.ends_at) + timedelta(minutes=5),
        ends_at=as_utc(keynote.ends_at) + timedelta(minutes=35),
        room_id=keynote.room_id,
    )
    result = ConstraintService().validate_event(event, [change])
    assert not result.feasible
    assert any(item.rule_id == "C1" and item.code == "ROOM_OVERLAP" for item in result.violations)


def test_dependency_and_locked_rules(db_session: Session) -> None:
    event = load_event(db_session, seed_id("event:nova"))
    panel = next(item for item in event.activities if item.code == "ACT-108")
    locked_change = ActivityChange(
        activity_id=panel.id,
        starts_at=as_utc(panel.starts_at) + timedelta(minutes=30),
        ends_at=as_utc(panel.ends_at) + timedelta(minutes=30),
    )
    locked_result = ConstraintService().validate_event(event, [locked_change])
    assert any(item.code == "LOCKED_ACTIVITY" for item in locked_result.violations)

    fireside = next(item for item in event.activities if item.code == "ACT-110")
    dependency_change = ActivityChange(
        activity_id=fireside.id,
        starts_at=as_utc(fireside.starts_at) - timedelta(minutes=90),
        ends_at=as_utc(fireside.ends_at) - timedelta(minutes=90),
    )
    dependency_result = ConstraintService().validate_event(event, [dependency_change])
    assert any(item.code == "DEPENDENCY_ORDER" for item in dependency_result.violations)


def test_staff_and_equipment_conflicts(db_session: Session) -> None:
    event = load_event(db_session, seed_id("event:nova"))
    keynote = next(item for item in event.activities if item.code == "ACT-103")
    responsible_ai = next(item for item in event.activities if item.code == "ACT-105")
    stage_manager_id = next(
        assignment.resource_id
        for assignment in keynote.assignments
        if assignment.role == "Stage manager"
    )
    staff_change = ActivityChange(
        activity_id=responsible_ai.id,
        assignment_resource_ids=[stage_manager_id],
    )
    staff_result = ConstraintService().validate_event(event, [staff_change])
    assert any(item.code == "STAFF_DOUBLE_BOOKED" for item in staff_result.violations)

    equipment = Resource(
        event_id=event.id,
        code="EQ-TEST-ONE",
        name="Single test codec",
        kind=ResourceKind.EQUIPMENT,
        quantity=1,
        capabilities=["codec"],
        availability=[],
    )
    event.resources.append(equipment)
    db_session.flush()
    keynote.assignments.append(Assignment(resource_id=equipment.id, units=1, role="Codec"))
    responsible_ai.assignments.append(Assignment(resource_id=equipment.id, units=1, role="Codec"))
    equipment_result = ConstraintService().validate_event(event)
    assert any(item.code == "EQUIPMENT_CAPACITY" for item in equipment_result.violations)
