import os

import pytest

from app.ai.contracts import DraftContent, LogisticsStrategies, PlanningIntent
from app.ai.draft_merge import ground_draft_timezone, merge_draft
from app.ai.planning_input import ground_planning_intent
from app.ai.providers import MockAIProvider
from app.api import planning
from app.config import Settings
from app.models import Resource, ResourceKind
from app.schemas import CrossActivityRules
from app.services.constraints import ConstraintService
from app.services.planning_rules import merge_rules
from app.services.schedule_solver import solve_schedule
from tests.test_event_setup_qa import setup_payload
from tests.test_submission_readiness import at, conference, session
from tests.test_v4_workflows import register


def test_explicit_zone_or_confirmation_controls_draft_clock_and_optional_questions():
    data = {
        "name": "Teaching conference",
        "venue": "Rotterdam, Netherlands",
        "timezone": "UTC",
        "timezone_suggestion": "Europe/Amsterdam",
        "local_starts_at": "2027-05-20T09:00",
        "local_ends_at": "2027-05-20T18:00",
        "activities": [{"title": "Session on design"}],
        "clarification_questions": [
            "What time should Session on design start?",
            "Should it take place in the Main Hall?",
        ],
    }
    initial = DraftContent.model_validate(data)
    ground_draft_timezone(
        initial, None, "A teaching conference in Rotterdam, Netherlands, 09:00 to 18:00."
    )
    baseline = merge_draft(initial, None, None)
    assert baseline.timezone is None and baseline.starts_at is None
    assert baseline.timezone_suggestion == "Europe/Amsterdam"
    assert baseline.missing_fields == ["Event time zone"] and not baseline.clarification_questions
    assert len(baseline.activities) == 1 and baseline.activities[0].duration_minutes is None

    clarified = DraftContent(venue=baseline.venue)
    ground_draft_timezone(clarified, baseline, "Use Europe/Amsterdam.")
    merged = merge_draft(clarified, baseline, baseline)
    assert merged.timezone == "Europe/Amsterdam" and merged.timezone_suggestion is None
    assert merged.starts_at == at(7) and merged.ends_at == at(16)


def unscheduled(title):
    activity = session(title, None, None, None)
    activity.duration_minutes = 60
    return activity


def test_repeated_exact_clock_fits_room_window_endpoints_after_normalization():
    event = conference([unscheduled("Studio Workshop")])
    event.ends_at = at(17)
    room = event.resources[0]
    room.availability = [
        {"start": at(a).isoformat(), "end": at(b).isoformat()} for a, b in [(9, 11), (13, 17)]
    ]
    for time, feasible in [
        ("09:00", True),
        ("10:00", True),
        ("10:30", False),
        ("11:30", False),
        ("12:30", False),
        ("13:00", True),
        ("16:00", True),
    ]:
        prompt = f"Schedule Studio Workshop at exactly {time} in Room A. Keep its duration."
        for preserve in (True, False):
            model = PlanningIntent(
                constraints=[
                    {"activity_id": "studio WORKSHOP", "room_id": "room a", "preserve": preserve}
                ],
                clarification_questions=[
                    "Room A is unavailable for Studio Workshop. Would you like to change the room?"
                ],
            )
            intent = ground_planning_intent(event, model, prompt)
            assert not intent.clarification_questions
            result = solve_schedule(event, intent, LogisticsStrategies())
            assert bool(result.solutions) == feasible, result.reason
            if feasible:
                plan = result.solutions[0]
                assert plan[0].starts_at.strftime("%H:%M") == time and plan[0].room_id == room.id
                assert ConstraintService().validate_event(event, plan).feasible
            else:
                assert "Room A is unavailable" in result.reason
    event.activities[0].setup_minutes = 1
    setup = ground_planning_intent(
        event, PlanningIntent(), "Schedule Studio Workshop at exactly 13:00 in Room A."
    )
    assert not solve_schedule(event, setup, LogisticsStrategies()).solutions


def test_staff_and_equipment_diagnostics_use_full_booking_windows_and_capacity():
    event = conference([unscheduled("Product session A"), unscheduled("Product session B")])
    staff = Resource(
        id="tech",
        code="TECH",
        name="Jordan",
        kind=ResourceKind.STAFF,
        is_active=True,
        quantity=1,
        capabilities=[],
        metadata_json={"roles": ["technician"]},
        availability=[{"start": at(9).isoformat(), "end": at(11).isoformat()}],
    )
    projector = Resource(
        id="proj",
        code="PROJ",
        name="Projector stock",
        kind=ResourceKind.EQUIPMENT,
        is_active=True,
        quantity=1,
        capabilities=["projector"],
        metadata_json={},
        availability=[{"start": at(10).isoformat(), "end": at(12).isoformat()}],
    )
    event.resources.extend([staff, projector])
    first, second = event.activities
    first.resource_requirements = [{"kind": "STAFF", "role": "technician"}]
    bad = ground_planning_intent(
        event, PlanningIntent(), "Schedule Product session A at exactly 11:00 in Room A."
    )
    rejected = solve_schedule(event, bad, LogisticsStrategies())
    assert (
        rejected.status == "INFEASIBLE"
        and "Jordan is unavailable" in rejected.reason
        and "09:00–11:00" in rejected.reason
    )

    first.resource_requirements = second.resource_requirements = [
        {"kind": "EQUIPMENT", "capability": "projector"}
    ]
    parallel = ground_planning_intent(
        event, PlanningIntent(), "Both activities must run from 11:00 to 12:00."
    )
    insufficient = solve_schedule(event, parallel, LogisticsStrategies())
    assert (
        insufficient.status == "INFEASIBLE"
        and "requires" not in insufficient.reason
        and "only 1 is available" in insufficient.reason
    )
    projector.quantity = 2
    feasible = solve_schedule(event, parallel, LogisticsStrategies())
    assert (
        feasible.solutions
        and ConstraintService().validate_event(event, feasible.solutions[0]).feasible
    )
    for change in feasible.solutions[0]:
        assert change.starts_at == at(11)
    assert len({change.room_id for change in feasible.solutions[0]}) == 2


def test_redundant_bounds_removed_but_contradictions_are_preserved():
    event = conference([unscheduled("Workshop")])
    first = CrossActivityRules(
        constraints=[{"activity_id": "Workshop", "earliest_start": at(10), "latest_end": at(11)}]
    )
    exact = CrossActivityRules(
        constraints=[{"activity_id": "Workshop", "fixed_start": at(10), "fixed_end": at(11)}]
    )
    assert merge_rules(first, exact) == exact
    contradicts = CrossActivityRules(
        constraints=[{"activity_id": "Workshop", "earliest_start": at(10, 30)}]
    )
    merged = merge_rules(exact, contradicts)
    result = solve_schedule(
        event, PlanningIntent.model_validate(merged.model_dump()), LogisticsStrategies()
    )
    assert result.status == "INFEASIBLE" and "requirements for Workshop conflict" in result.reason


def test_draft_preserves_a_declared_unscheduled_activity_when_extraction_skips_it(
    client, monkeypatch
):
    async def omit_activity(self, role, instruction, data, schema):
        return DraftContent(
            name="Operations briefing",
            timezone="UTC",
            starts_at=at(9),
            ends_at=at(12),
            clarification_questions=["What time should Product training start?"],
        )

    monkeypatch.setattr(MockAIProvider, "run", omit_activity)
    headers = register(client, "declared-activity@example.com")
    response = client.post(
        "/api/v1/event-drafts/interpret",
        headers=headers,
        json={
            "text": "Run a briefing in UTC.\nActivity:\n- Product training: 60 minutes, 20 attendees.\nSchedule it later."
        },
    )
    assert response.is_success, response.text
    draft = response.json()["draft"]
    assert not draft["clarification_questions"] and not draft["missing_fields"]
    saved = client.post(
        "/api/v1/events", headers=headers, json=setup_payload(DraftContent.model_validate(draft))
    )
    assert saved.status_code == 201, saved.text
    item = client.get(f"/api/v1/events/{saved.json()['id']}/snapshot", headers=headers).json()[
        "activities"
    ][0]
    assert item["title"] == "Product training" and item["duration_minutes"] == 60
    assert item["starts_at"] is None and item["room_id"] is None


@pytest.mark.skipif(
    os.getenv("MISSIONFLOW_LIVE_GEMINI") != "1", reason="Explicit opt-in uses Gemini quota"
)
def test_live_omission_reproducer_and_exact_staff_shift(client, monkeypatch):
    settings = Settings(ai_provider="gemini", ai_requests_per_minute=8, ai_max_proposals=1)
    monkeypatch.setattr(planning, "get_settings", lambda: settings)
    headers = register(client, "live-regression@example.com")
    response = client.post(
        "/api/v1/event-drafts/interpret",
        headers=headers,
        json={
            "text": (
                "Create an event named Staff Availability Test on April 13, 2027, from 09:00 to 17:00 in Tel Aviv, Israel, using the Asia/Jerusalem time zone. Expected attendance: 80 people.\n"
                "Room:\n- Main Hall: capacity of 100 people, available throughout the event.\n"
                "Staff:\n- Daniel Cohen: AV technician, available only from 09:00 to 12:00.\n- No other staff members are available.\n"
                "Activity:\n- Technical Presentation: 60 minutes, 80 attendees, requires one AV technician.\n"
                "Staff availability is mandatory. The activity must be assigned an AV technician for its entire duration. Do not assign a specific start time yet."
            )
        },
    )
    assert response.status_code == 200, response.text
    draft = DraftContent.model_validate(response.json()["draft"])
    assert draft.timezone == "Asia/Jerusalem" and not draft.unresolved_requirements
    [activity] = draft.activities
    assert (
        activity.title == "Technical Presentation"
        and activity.duration_minutes == 60
        and activity.resource_requirements
    )
    saved = client.post("/api/v1/events", headers=headers, json=setup_payload(draft))
    assert saved.status_code == 201, saved.text
    event = saved.json()
    url = f"/api/v1/events/{event['id']}/schedule/plan"
    placements = []
    for index in range(2):
        preview = client.post(
            url,
            headers={**headers, "If-Match": str(event["version"])},
            json={
                "text": (
                    "Schedule Technical Presentation on April 13, 2027, at exactly 10:00 in Main Hall. Keep its original duration and required technician. The time and room are mandatory."
                )
            },
        )
        assert preview.status_code == 200, preview.text
        proposals = preview.json()["proposals"]
        assert proposals, preview.text
        placements.append(proposals[0]["changes"])
        if index == 0:
            rejected = client.post(
                f"/api/v1/proposals/{proposals[0]['id']}/reject", headers=headers
            )
            assert rejected.is_success, rejected.text
    assert placements[0] == placements[1]
    assert placements[0][0]["starts_at"].startswith("2027-04-13T07:00")


@pytest.mark.skipif(
    os.getenv("MISSIONFLOW_LIVE_GEMINI") != "1", reason="Explicit opt-in uses Gemini quota"
)
def test_live_time_zone_suggestion_keeps_the_local_clock_unconfirmed(client, monkeypatch):
    settings = Settings(ai_provider="gemini", ai_max_proposals=1)
    monkeypatch.setattr(planning, "get_settings", lambda: settings)
    headers = register(client, "live-zone-qa@example.com")

    def interpret(location):
        response = client.post(
            "/api/v1/event-drafts/interpret",
            headers=headers,
            json={
                "text": (
                    f"Plan a science workshop on 20 May 2027 from 09:00 to 17:00 at {location}. Include a 45-minute introduction."
                )
            },
        )
        assert response.status_code == 200, response.text
        return DraftContent.model_validate(response.json()["draft"])

    clear = interpret("Rotterdam, Netherlands")
    assert clear.timezone_suggestion == "Europe/Amsterdam"
    ambiguous = interpret("Springfield, with no state or country specified")
    assert ambiguous.timezone_suggestion is None
    for draft in (clear, ambiguous):
        assert draft.timezone is None and draft.starts_at is None
        assert draft.local_starts_at.hour == 9 and draft.local_ends_at.hour == 17
