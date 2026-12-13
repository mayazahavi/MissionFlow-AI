import asyncio
import os
from types import SimpleNamespace

import httpx
import pytest

from app.ai.agents import EventSetupAgent
from app.ai.contracts import DraftBasics, DraftContent, DraftScheduling, LogisticsStrategies, PlanningIntent
from app.ai.draft_merge import merge_draft
from app.ai.orchestrator import AIOrchestrator
from app.ai.providers import AIProviderError, GeminiAIProvider
from app.config import Settings
from app.models import Event, Proposal
from app.schemas import ActivityChange, ActivitySchedulingRule
from app.services.constraints import ConstraintService
from app.services.schedule_solver import solve_schedule
from tests.test_v4_workflows import register


def setup_payload(draft):
    data = draft.model_dump(mode="json")
    return {
        **{key: data[key] for key in ("name", "timezone", "starts_at", "ends_at", "planning_rules")},
        "resources": [{"code": row["draft_id"], "name": row["name"], "kind": row["kind"], "capacity": row["capacity"],
                       "quantity": row["quantity"] or 1, "capabilities": row["capabilities"], "availability": row["availability"],
                       "metadata": {"roles": row["roles"]}} for row in data["resource_placeholders"]],
        "activities": [{"code": row["draft_id"], "title": row["title"], "duration_minutes": row["duration_minutes"],
                        "expected_attendance": row["attendance"] or 0, "required_capabilities": row["requirements"],
                        "resource_requirements": row["resource_requirements"]} for row in data["activities"]],
    }


def test_draft_availability_and_resource_demands_reach_solver_and_validator(client, db_session):
    extracted = DraftContent.model_validate({
        "name": "Production workshop", "timezone": "Asia/Jerusalem", "starts_at": "2027-04-12T09:00:00+03:00",
        "ends_at": "2027-04-12T17:00:00+03:00",
        "resource_placeholders": [
            {"draft_id": "hall", "name": "Studio", "kind": "ROOM", "capacity": 100, "capabilities": ["Projector"],
             "availability": [{"start": "09:00", "end": "13:00"}, {"start": "15:00", "end": "16:00"}]},
            {"name": "Operator", "kind": "STAFF", "roles": ["AV technician"],
             "availability": [{"start": "10:00", "end": "12:00"}]},
            {"name": "Microphone kit", "kind": "EQUIPMENT", "quantity": 2, "capabilities": ["wireless microphone"],
             "availability": [{"start": "10:30", "end": "13:00"}]},
        ],
        "activities": [{"title": "Opening session", "duration_minutes": 60, "attendance": 50,
                        "requirements": ["projector", "AV Technician", "wireless microphone"],
                        "resource_requirements": [{"kind": "EQUIPMENT", "capability": "wireless microphone", "units": 2},
                                                  {"kind": "STAFF", "capability": "AV technician"}]}],
        "clarification_questions": ["Studio is available from 09:00 to 13:00."],
    })
    draft = merge_draft(extracted, None, None)
    draft.resource_placeholders[0].confirmed = True
    followup = DraftContent.model_validate({"resource_placeholders": [{
        "draft_id": draft.resource_placeholders[0].draft_id, "name": "Studio", "kind": "ROOM",
        "availability": [{"start": "09:00", "end": "13:00"}],
    }]})
    updated = merge_draft(followup, draft, draft)
    assert updated.resource_placeholders[0].confirmed and len(updated.resource_placeholders[0].availability) == 2
    assert not updated.clarification_questions and not updated.availability_questions
    assert updated.activities[0].requirements == ["projector"]
    assert {row.kind: row.units for row in updated.activities[0].resource_requirements} == {"EQUIPMENT": 2, "STAFF": 1}
    [staff_requirement] = [row for row in updated.activities[0].resource_requirements if row.kind == "STAFF"]
    assert staff_requirement.role == "AV technician" and not staff_requirement.capability

    headers = register(client, "resource-demands@example.com")
    saved = client.post("/api/v1/events", headers=headers, json=setup_payload(updated))
    assert saved.status_code == 201, saved.text
    event_id = saved.json()["id"]
    root = f"/api/v1/events/{event_id}"
    snapshot = client.get(f"{root}/snapshot", headers=headers).json()
    activity = snapshot["activities"][0]
    room = next(row for row in snapshot["resources"] if row["kind"] == "ROOM")
    assert len(room["availability"]) == 2
    assert len(activity["resource_requirements"]) == 2 and activity["assignments"] == []

    event = db_session.get(Event, event_id)
    def plan(at):
        return solve_schedule(event, PlanningIntent(constraints=[ActivitySchedulingRule(
            activity_id=activity["id"], room_id=room["id"], fixed_start=f"2027-04-12T{at}:00+03:00",
        )]), LogisticsStrategies())

    feasible = plan("11:00")
    assert feasible.solutions
    solution = feasible.solutions[0]
    assert sorted(assignment.units for assignment in solution[0].assignments) == [1, 2]
    assert ConstraintService().validate_event(event, solution).feasible
    for hour in ("10:00", "11:01", "12:30", "14:00", "15:00"):
        assert plan(hour).status == "INFEASIBLE"
    wrong = ActivityChange.model_validate({**solution[0].model_dump(), "starts_at": "2027-04-12T09:30:00Z", "ends_at": "2027-04-12T10:30:00Z"})
    assert "ROOM_UNAVAILABLE" in {row.code for row in ConstraintService().validate_event(event, [wrong]).violations}
    missing = solution[0].model_dump()
    missing["assignments"] = []
    assert {"UNASSIGNED_STAFF", "UNASSIGNED_EQUIPMENT"} <= {
        row.code for row in ConstraintService().validate_event(event, [missing]).violations
    }
    bad_preview = Proposal(
        kind="schedule", event_id=event.id, base_version=event.version, title="Invalid before approval",
        changes=[wrong.model_dump(mode="json", exclude_unset=True)], validation={"feasible": True},
    )
    db_session.add(bad_preview)
    db_session.commit()
    rejected = client.post(f"/api/v1/schedule-proposals/{bad_preview.id}/approve", headers=headers, json={"base_version": event.version})
    assert rejected.status_code == 422, rejected.text
    assert client.get(f"{root}/snapshot", headers=headers).json() == snapshot


def test_clear_local_availability_is_preserved_and_ambiguous_multiday_needs_review():
    content = {
        "name": "Bilingual workshop", "timezone": "Asia/Jerusalem", "starts_at": "2027-04-12T09:00:00+03:00",
        "ends_at": "2027-04-12T17:00:00+03:00",
        "resource_placeholders": [{"kind": "ROOM", "name": "אולם גפן", "capacity": 100}],
    }
    brief = "אולם גפן זמין רק מ־09:00 עד 13:00."
    draft = merge_draft(DraftContent.model_validate(content), None, None, brief)
    window = draft.resource_placeholders[0].availability[0]
    assert window.start == "2027-04-12T06:00:00+00:00" and window.end == "2027-04-12T10:00:00+00:00"
    assert not draft.availability_questions
    content["ends_at"] = "2027-04-13T17:00:00+03:00"
    ambiguous = merge_draft(DraftContent.model_validate(content), None, None, brief)
    assert ambiguous.resource_placeholders[0].availability[0].start == "09:00"
    assert "אולם גפן" in next(iter(ambiguous.availability_questions.values()))


@pytest.mark.parametrize(("status", "reason", "text", "code"), [
    (400, None, None, "AI_REQUEST_REJECTED"),
    (200, "MAX_TOKENS", "{", "AI_OUTPUT_LIMIT"),
    (200, "STOP", "not json", "AI_OUTPUT_UNREADABLE"),
    (200, "STOP", '{"name": 42}', "AI_OUTPUT_INVALID"),
])
def test_gemini_distinguishes_transport_output_errors(monkeypatch, status, reason, text, code):
    original = httpx.AsyncClient
    payload = {"candidates": [{"finishReason": reason, "content": {"parts": [{"text": text}]}}]} if reason else {}
    transport = httpx.MockTransport(lambda request: httpx.Response(status, json=payload))
    monkeypatch.setattr(httpx, "AsyncClient", lambda **options: original(transport=transport, **options))
    provider = GeminiAIProvider(Settings(_env_file=None, ai_provider="gemini", gemini_api_key="test-fixture", ai_max_retries=0, ai_requests_per_minute=12))
    with pytest.raises(AIProviderError) as failure:
        asyncio.run(provider.run("event_setup", "Extract an event draft", {"text": "Plan a seminar"}, DraftContent))
    assert failure.value.code == code


def test_short_brief_with_required_order_gets_a_dedicated_rules_pass():
    stages = []

    async def run(role, instruction, data, schema):
        stages.append(schema)
        if schema is DraftBasics:
            return DraftBasics(activities=[{"title": "Introduction", "draft_id": "intro"}, {"title": "Training", "draft_id": "training"}])
        assert data["activities"] == {"intro": "Introduction", "training": "Training"}
        return DraftScheduling()

    agent = EventSetupAgent(SimpleNamespace(simulated=False, run=run))
    result = asyncio.run(agent.run("Introduction must end before Training.", None))
    assert stages == [DraftBasics, DraftScheduling]
    assert result.unresolved_requirements


DETAILED_BRIEF = """Create a technology conference called FutureTech Innovation Summit 2027, taking place on March 15, 2027, from 09:00 to 18:00 at Tel Aviv Convention Center, Israel, using the Asia/Jerusalem time zone.
Expected attendance: 150 participants.
Available rooms:
- Main Hall: capacity 200, projector and sound system.
- Innovation Room: capacity 100, projector and Wi-Fi.
- Workshop Room: capacity 60, whiteboard and Wi-Fi.
Available staff from 09:00 to 18:00:
- Daniel Cohen: AV technician.
- Sarah Levi: AV technician.
- Alex Morgan: event coordinator.
- Emily Davis: event coordinator.
Available shared equipment:
- 2 portable projectors.
- 2 wireless microphones.
- 1 portable sound system.
Planned activities:
- Opening Keynote: 60 minutes, 150 attendees, requires a projector, sound system and an AV technician.
- AI Innovation Panel: 45 minutes, 90 attendees, requires a projector and an AV technician.
- Cybersecurity Workshop: 60 minutes, 50 attendees, requires Wi-Fi and an event coordinator.
- Cloud Computing Workshop: 60 minutes, 50 attendees, requires Wi-Fi and an event coordinator.
- Networking Lunch: 60 minutes, 150 attendees.
- Startup Pitch Competition: 60 minutes, 90 attendees, requires a projector and an AV technician.
- Closing Keynote: 30 minutes, 150 attendees, requires a projector, sound system and an AV technician.
The Opening Keynote must be the first activity, and the Closing Keynote must be the last activity. All activities must finish by 18:00. Avoid room, staff and equipment conflicts."""

AVAILABILITY_BRIEF = """Create a business conference called Resource Availability Test on April 12, 2027, from 09:00 to 17:00 in Tel Aviv, for 80 attendees, using the Asia/Jerusalem time zone.
Available rooms:
- Main Hall: capacity 100, projector, available only from 09:00 to 13:00.
- Room A: capacity 100, projector, available throughout the event.
Available staff:
- Daniel: AV technician, available only from 10:00 to 12:00.
- Sarah: AV technician, available only from 13:00 to 17:00.
Activities:
- Opening Keynote: 60 minutes, 80 attendees, requires a projector.
- Expert Panel: 45 minutes, 60 attendees, requires a projector."""


@pytest.mark.skipif(os.getenv("MISSIONFLOW_LIVE_GEMINI") != "1", reason="Explicit opt-in uses Gemini quota")
def test_live_event_setup_handles_detailed_briefs_and_persists_availability(client):
    settings = Settings(ai_provider="gemini", ai_requests_per_minute=8)
    pipeline = AIOrchestrator(GeminiAIProvider(settings), ConstraintService(), settings)

    async def generate(brief, previous=None):
        pipeline.start("event-setup-qa")
        return await pipeline.create_draft(brief, previous, previous)

    detailed = asyncio.run(generate(DETAILED_BRIEF))
    assert len(detailed.activities) == 7
    assert len(detailed.resource_placeholders) == 10
    keynote = next(row for row in detailed.activities if row.title.casefold() == "opening keynote")
    assert "av technician" not in {value.casefold() for value in keynote.requirements}
    assert any("av technician" == row.role.casefold() for row in keynote.resource_requirements)
    assert not detailed.unresolved_requirements

    available = asyncio.run(generate(AVAILABILITY_BRIEF))
    assert len(available.activities) == 2 and len(available.resource_placeholders) == 4
    assert not available.unresolved_requirements and not available.availability_questions
    merged = asyncio.run(generate("נא לשמור על חלונות הזמינות והנתונים הקיימים. אין צורך בציוד נוסף או בפעילויות נוספות.", available))
    assert len(merged.activities) == 2 and len(merged.resource_placeholders) == 4
    assert not merged.unresolved_requirements and not merged.availability_questions
    headers = register(client, "live-availability@example.com")
    saved = client.post("/api/v1/events", headers=headers, json=setup_payload(merged))
    assert saved.status_code == 201, saved.text
    snapshot = client.get(f"/api/v1/events/{saved.json()['id']}/snapshot", headers=headers).json()
    windows = {row["name"].casefold(): row["availability"] for row in snapshot["resources"]}
    assert windows["main hall"][0]["start"].startswith("2027-04-12T06:00")
    assert windows["main hall"][0]["end"].startswith("2027-04-12T10:00")
    assert windows["daniel"][0]["start"].startswith("2027-04-12T07:00")
    assert windows["sarah"][0]["end"].startswith("2027-04-12T14:00")
