from dataclasses import replace
from datetime import UTC, datetime

from app.ai.contracts import (
    DraftContent,
    IncidentExtraction,
    IncidentFacts,
    LogisticsStrategies,
    PlanningIntent,
    ScenarioHypothesis,
    Unavailability,
)
from app.ai.draft_merge import merge_draft
from app.ai.incident_facts import ground_incident
from app.ai.orchestrator import event_context, facts_problems
from app.ai.providers import MockAIProvider
from app.api.simulations import _simulation
from app.models import Activity, ActivityStatus, Event, EventStatus, Resource, ResourceKind
from app.schemas import ActivityChange, CrossActivityRules
from app.services.constraints import ConstraintService, canonical_diff, impact_for_diff, supports_role
from app.services.schedule_solver import solve_schedule
from tests.test_operational_continuity import make_event
from tests.test_v4_workflows import register


def at(hour, minute=0):
    return datetime(2027, 5, 20, hour, minute, tzinfo=UTC)


def session(key, start, end, room_id, *, setup=0, locked=False):
    return Activity(
        id=key, title=key, code=key, status=ActivityStatus.CONFIRMED,
        starts_at=start, ends_at=end, room_id=room_id, locked=locked,
        setup_minutes=setup, teardown_minutes=0, priority=1, required_capabilities=[],
        expected_attendance=20,
    )


def conference(activities):
    return Event(
        id="submission-test", name="Submission test", timezone="UTC", starts_at=at(9), ends_at=at(12),
        planning_rules={}, version=1, status=EventStatus.DRAFT,
        resources=[Resource(id=room, kind=ResourceKind.ROOM, name=room, code=room, is_active=True,
                            capacity=100, quantity=1, capabilities=[], availability=[], metadata_json={})
                   for room in ("Room A", "Room B")],
        activities=activities,
    )


def test_first_schedule_minimizes_the_reported_disruption_for_room_time_tradeoff():
    event = conference([session("Keynote", at(10), at(10, 30), "Room A")])
    outage = Unavailability(resource_id="Room A", starts_at=at(9, 55), ends_at=at(10, 5))
    result = solve_schedule(event, PlanningIntent(), LogisticsStrategies(), closures=(outage,))
    assert result.status == "FEASIBLE"
    change = result.solutions[0][0]
    assert change.room_id == "Room A" and change.starts_at == at(10, 5)
    constraints = ConstraintService()
    baseline = replace(constraints.snapshot(event), closures=(outage,))
    move_rooms = [ActivityChange(activity_id="Keynote", room_id="Room B")]
    for solution in [result.solutions[0], move_rooms]:
        after, errors = constraints.apply_changes(baseline, solution)
        assert constraints.validate_snapshot(after, errors).feasible
    def score(solution):
        return impact_for_diff(canonical_diff(event, solution), event)["disruption_score"]
    assert score(result.solutions[0]) < score(move_rooms)


def test_required_incident_gap_is_reviewed_and_enforced_across_rooms():
    event = conference([
        session("Keynote", at(10), at(10, 30), "Room A"),
        session("Panel", at(11), at(11, 30), "Room B", locked=True),
    ])
    text = "The Keynote speaker is 20 minutes late. A gap of at least 15 minutes between the Keynote and Panel is mandatory."
    facts = IncidentFacts(type="SPEAKER_DELAY", activity_id="Keynote", delay_minutes=20,
                          preserve_activity_ids=["Panel"])
    assert any("required time gap" in issue for issue in facts_problems(event, facts, text))
    facts.planning_rules = CrossActivityRules(
        dependencies=[{"predecessor_id": "Keynote", "successor_id": "Panel", "minimum_gap_minutes": 15}]
    )
    assert facts_problems(event, facts, text) == []
    assert solve_schedule(event, PlanningIntent(), LogisticsStrategies(), facts=facts).status == "INFEASIBLE"


def test_partial_outage_is_retained_and_invalid_draft_timezone_needs_clarification():
    event = conference([session("Keynote", at(10), at(10, 30), "Room A")])
    first = IncidentExtraction(type="ROOM_UNAVAILABLE", unavailability={"resource_id": "Room A", "starts_at": "10:00"})
    context = event_context(event)
    partial = ground_incident(event, first, context)
    assert partial.unavailability is None
    assert partial.reported_unavailability.starts_at == "10:00"
    assert partial.reported_unavailability.resource_id == "Room A"
    followup = IncidentExtraction(type="ROOM_UNAVAILABLE", unavailability={"ends_at": "11:00"})
    resolved = ground_incident(event, followup, context, partial.reported_unavailability)
    assert resolved.unavailability.resource_id == "Room A"
    assert resolved.unavailability.starts_at == at(10) and resolved.unavailability.ends_at == at(11)
    draft = merge_draft(DraftContent(name="Conference", timezone="Invalid/Zone", starts_at=at(9), ends_at=at(11)), None, None)
    assert draft.timezone is None
    assert "Event time zone" in draft.missing_fields


def test_simulation_counts_actual_changes_and_clips_outage_to_room_setup():
    event = conference([session("Keynote", at(10), at(10, 30), "Room A", setup=15)])
    result = _simulation(event, ScenarioHypothesis(unavailability=[{
        "resource_id": "Room A", "starts_at": at(9, 50), "ends_at": at(9, 55),
    }]))
    [violation] = result.validation.violations
    assert (violation.interval_start, violation.interval_end) == (at(9, 50), at(9, 55))
    assert result.affected_activity_ids == ["Keynote"]
    assert _simulation(event, ScenarioHypothesis(changes=[{
        "activity_id": "Keynote", "room_id": "Room A",
    }])).affected_activity_ids == []
    assert not supports_role(Resource(kind=ResourceKind.STAFF, metadata_json={}), "Technician")


def test_approved_required_room_and_time_window_are_used_in_later_plans(client, monkeypatch, db_session):
    headers = register(client, "saved-hard-rules@example.com")
    path, snapshot, rooms, activities = make_event(client, headers)
    version = snapshot["event"]["version"]
    original = MockAIProvider.run

    async def structured_plan(self, role, instruction, data, schema):
        if role == "planning":
            return PlanningIntent(constraints=[{
                "activity_id": activities["KEY"], "room_id": rooms["ROOM-A"],
                "earliest_start": "2027-02-20T19:00:00+02:00",
            }])
        return await original(self, role, instruction, data, schema)

    monkeypatch.setattr(MockAIProvider, "run", structured_plan)
    generated = client.post(f"{path}/schedule/plan", json={"text": "Put Keynote in Room A after 19:00."},
                            headers={**headers, "If-Match": str(version)})
    assert generated.status_code == 200, generated.text
    proposal = generated.json()["proposals"][0]
    approved = client.post(f"/api/v1/schedule-proposals/{proposal['id']}/approve",
                           headers=headers, json={"base_version": version})
    assert approved.status_code == 200, approved.text
    saved = client.get(f"{path}/snapshot", headers=headers).json()
    assert saved["planning_rules"]["constraints"][0]["room_id"] == rooms["ROOM-A"]
    event = db_session.get(Event, snapshot["event"]["id"])
    violation = ConstraintService().validate_event(event, [ActivityChange(activity_id=activities["KEY"], room_id=rooms["MAIN"])])
    assert any(row.code == "REQUIRED_ACTIVITY_ROOM" for row in violation.violations)
    later = solve_schedule(event, PlanningIntent(), LogisticsStrategies())
    assert later.status == "FEASIBLE"
    assert all(row.activity_id != activities["KEY"] or row.room_id == rooms["ROOM-A"] for row in later.solutions[0])
    stale = client.patch(f"{path}/planning-rules", headers={**headers, "If-Match": str(version)}, json={})
    assert stale.status_code == 409
    removed = client.patch(f"{path}/planning-rules", headers={**headers, "If-Match": str(saved["event"]["version"])}, json={})
    assert removed.status_code == 200, removed.text
    after = client.get(f"{path}/snapshot", headers=headers).json()
    assert after["planning_rules"]["constraints"] == []
    assert after["activities"] == saved["activities"]
    history = client.get(f"{path}/history", headers=headers).json()
    assert history[0]["action"] == "PLANNING_RULES_UPDATED"
