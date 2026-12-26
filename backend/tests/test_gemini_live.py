"""Opt-in tests. Run with MISSIONFLOW_LIVE_GEMINI=1 and the server's local .env."""

from __future__ import annotations

import os
from datetime import UTC, datetime
from time import sleep

import pytest
from sqlalchemy import select

from app.api import planning
from app.config import Settings
from app.database import SessionLocal
from app.models import AIExecution
from tests.test_v4_workflows import register

pytestmark = pytest.mark.skipif(
    os.getenv("MISSIONFLOW_LIVE_GEMINI") != "1", reason="Requires explicit opt-in and Gemini quota"
)


def test_live_mandatory_incident_gap_is_checked():
    import asyncio

    from app.ai.agents import IncidentAnalysisAgent
    from app.ai.contracts import LogisticsStrategies, PlanningIntent
    from app.ai.incident_facts import ground_incident
    from app.ai.orchestrator import event_context, facts_problems
    from app.ai.providers import GeminiAIProvider
    from app.services.schedule_solver import solve_schedule
    from tests.test_submission_readiness import at, conference, session

    event = conference([
        session("Opening Keynote", at(10), at(10, 30), "Room A"),
        session("Expert Panel", at(11), at(11, 30), "Room B", locked=True),
    ])
    text = (
        "The Opening Keynote speaker will arrive 20 minutes late. Keep the Expert Panel at its scheduled time and room. "
        "A gap of at least 15 minutes between the end of the Opening Keynote and the start of the Expert Panel is mandatory."
    )
    provider = GeminiAIProvider(Settings(ai_provider="gemini"))
    context = event_context(event)
    facts = ground_incident(event, asyncio.run(IncidentAnalysisAgent(provider).run(text, context)), context)
    assert facts.type == "SPEAKER_DELAY"
    assert facts.activity_id == "Opening Keynote" and facts.delay_minutes == 20
    assert "Expert Panel" in facts.preserve_activity_ids
    problems = facts_problems(event, facts, text)
    if problems:
        assert any("gap" in question.casefold() for question in problems)
        print("Live mandatory gap: stopped for explicit review before proposing a schedule.")
    else:
        assert any(row.minimum_gap_minutes >= 15 for row in facts.planning_rules.dependencies)
        result = solve_schedule(event, PlanningIntent(), LogisticsStrategies(), facts=facts)
        assert result.status == "INFEASIBLE" and not result.solutions
        print("Live mandatory gap: extracted the 15-minute requirement and rejected an infeasible recovery.")


def test_live_gemini_workflows(client, monkeypatch):
    settings = Settings(ai_provider="gemini", ai_max_proposals=1)
    assert settings.gemini_api_key, "Set the server's local Gemini API key for this opt-in test."
    monkeypatch.setattr(planning, "get_settings", lambda: settings)
    headers = register(client, "gemini-live@example.com")
    requests = set()

    def call(method, path, expected=200, **kwargs):
        for wait_seconds in (0, 4, 8):
            if wait_seconds:
                sleep(wait_seconds)
            response = client.request(method, f"/api/v1{path}", headers=headers, **kwargs)
            request_id = response.headers["X-Request-ID"]
            requests.add(request_id)
            if (
                response.status_code != 503
                or response.json()["detail"]["code"] != "AI_PROVIDER_ERROR"
            ):
                break
        assert response.status_code == expected, (request_id, response.text)
        return response.json()

    draft = call(
        "POST",
        "/event-drafts/interpret",
        json={
            "text": "Plan Operations Summit for 150 attendees on 20 December 2026 from 17:22 to 21:00 Asia/Jerusalem. Main Hall seats 300. Include a 30-minute Opening Keynote."
        },
    )["draft"]
    assert draft["name"] == "Operations Summit"
    assert draft["expected_attendance"] == 150
    assert draft["activities"][0]["duration_minutes"] == 30

    event = call(
        "POST",
        "/events",
        expected=201,
        json={
            "name": "Operations Summit",
            "timezone": "Asia/Jerusalem",
            "starts_at": "2026-12-20T17:22:00+02:00",
            "ends_at": "2026-12-20T21:00:00+02:00",
            "resources": [
                {"name": "Main Hall", "code": "MAIN", "kind": "ROOM", "capacity": 300},
                {"name": "Room A", "code": "ROOM-A", "kind": "ROOM", "capacity": 120},
                {"name": "Room B", "code": "ROOM-B", "kind": "ROOM", "capacity": 300},
                {"name": "Stage Technician", "code": "TECH", "kind": "STAFF"},
                {"name": "Main Projector", "code": "PROJECTOR", "kind": "EQUIPMENT", "quantity": 1},
            ],
        },
    )
    root = f"/events/{event['id']}"
    rooms = {item["code"]: item["id"] for item in call("GET", f"{root}/snapshot")["resources"]}
    activities = []
    for index, (title, code, room, start, end, count) in enumerate(
        [
            ("Opening Keynote", "KEYNOTE", "MAIN", "17:30", "18:00", 150),
            ("Cybersecurity Panel", "PANEL", "ROOM-A", "18:00", "18:45", 100),
        ]
    ):
        response = client.post(
            f"/api/v1{root}/activities",
            headers={**headers, "If-Match": str(event["version"] + index)},
            json={
                "title": title,
                "code": code,
                "room_id": rooms[room],
                "expected_attendance": count,
                "starts_at": f"2026-12-20T{start}:00+02:00",
                "ends_at": f"2026-12-20T{end}:00+02:00",
            },
        )
        assert response.status_code == 201, response.text
        activities.append(response.json()["id"])
    keynote, panel = activities
    baseline = call("GET", f"{root}/snapshot")

    def report(text):
        incident = call("POST", f"{root}/incidents", expected=201, json={"raw_text": text})
        path = f"/incidents/{incident['id']}"
        result = call("POST", f"{path}/interpret")
        assert not result["simulated"] and result["provider_mode"] == "gemini"
        return path, result["incident"]

    path, outage = report(
        "The Main Hall is unavailable due to a technical problem between 17:00 and 19:00. "
        "Find an alternative room for the Opening Keynote without changing the Cybersecurity Panel's scheduled time or location."
    )
    assert outage["status"] == "REVIEW_REQUIRED", outage["interpretation"]
    facts = outage["interpretation"]
    assert facts["type"] == "ROOM_UNAVAILABLE"
    assert facts["activity_id"] == keynote and facts["preserve_activity_ids"] == [panel]
    assert facts["unavailability"]["resource_id"] == rooms["MAIN"]
    assert datetime.fromisoformat(facts["unavailability"]["starts_at"]) == datetime(
        2026, 12, 20, 15, tzinfo=UTC
    )
    assert datetime.fromisoformat(facts["unavailability"]["ends_at"]) == datetime(
        2026, 12, 20, 17, tzinfo=UTC
    )
    call(
        "POST",
        f"{path}/confirm",
        json={"base_version": outage["interpretation_version"], "facts": facts},
    )
    recovery = call("POST", f"{path}/generate")
    assert recovery["proposals"] and not recovery["simulated"], recovery["status"]
    assert all(row["validation"]["feasible"] for row in recovery["proposals"])
    assert all(
        panel not in {change["activity_id"] for change in row["changes"]}
        for row in recovery["proposals"]
    )
    assert any(
        change.get("room_id") == rooms["ROOM-B"]
        for row in recovery["proposals"]
        for change in row["changes"]
    )
    assert call("GET", f"{root}/snapshot") == baseline
    proposal = recovery["proposals"][0]
    call(
        "POST",
        f"/proposals/{proposal['id']}/approve",
        json={"base_version": proposal["base_version"]},
    )
    baseline = call("GET", f"{root}/snapshot")
    assert any(
        item["resource_id"] == rooms["MAIN"]
        for row in baseline["resources"]
        for item in row["outages"]
    )

    _, delay = report(
        "הדובר של Opening Keynote מאחר ב־25 דקות. אסור לשנות את השעה או האולם של Cybersecurity Panel."
    )
    assert delay["status"] == "REVIEW_REQUIRED", delay["interpretation"]
    assert delay["interpretation"]["delay_minutes"] == 25
    assert delay["interpretation"]["activity_id"] == keynote
    assert delay["interpretation"]["preserve_activity_ids"] == [panel]

    path, incomplete = report("המקרן Main Projector לא זמין החל מ־18:00.")
    assert incomplete["status"] == "NEEDS_CLARIFICATION", incomplete["interpretation"]
    assert incomplete["interpretation"]["clarification_questions"]
    count = len(call("GET", f"{root}/incidents"))
    corrected = call(
        "POST",
        f"{path}/clarify",
        json={"text": "המקרן Main Projector אינו זמין מ־18:00 עד 19:00 ביום 20 בדצמבר 2026."},
    )["incident"]
    assert corrected["id"] == incomplete["id"] and corrected["status"] == "REVIEW_REQUIRED", (
        corrected["interpretation"]
    )
    assert corrected["interpretation"]["unavailability"]["resource_id"] == rooms["PROJECTOR"]
    assert len(call("GET", f"{root}/incidents")) == count

    _, staff = report("Stage Technician will be off duty from 6:00 p.m. to 7:30 p.m. local time.")
    assert staff["status"] == "REVIEW_REQUIRED", staff["interpretation"]
    assert staff["interpretation"]["type"] == "STAFF_UNAVAILABLE"
    assert staff["interpretation"]["unavailability"]["resource_id"] == rooms["TECH"]
    assert datetime.fromisoformat(staff["interpretation"]["unavailability"]["ends_at"]) == datetime(
        2026, 12, 20, 17, 30, tzinfo=UTC
    )

    hypothetical = call(
        "POST",
        f"{root}/simulate/interpret",
        json={
            "text": "What if both Room A and Room B are unavailable on 20 December 2026 from 17:30 to 19:00 UTC+02:00?"
        },
    )
    assert not hypothetical["hypothesis"]["clarification_questions"]
    simulation = call("POST", f"{root}/simulate", json=hypothetical)
    assert {panel, keynote}.issubset(simulation["affected_activity_ids"])
    assert len(simulation["outage_windows"]) == 3
    # Approval saved the panel's exact room and slot as a hard requirement.
    # Blocking that room makes this scenario infeasible even with free time later.
    protected = next(
        row for row in baseline["planning_rules"]["constraints"] if row["activity_id"] == panel
    )
    assert protected["room_id"] == rooms["ROOM-A"]
    assert protected["fixed_start"] and protected["fixed_end"]
    assert simulation["search_status"] == "INFEASIBLE"
    assert simulation["search_reason"] and not simulation["alternatives"]
    assert simulation["active_plan_unchanged"]
    assert call("GET", f"{root}/snapshot") == baseline

    # Isolate the movable session to exercise the actual explanation path.
    hypothetical = call(
        "POST",
        f"{root}/simulate/interpret",
        json={
            "text": "What if Room B alone is unavailable on 20 December 2026 from 17:30 "
            "to 19:00 UTC+02:00? Allow rescheduling while keeping existing requirements."
        },
    )
    assert not hypothetical["hypothesis"]["clarification_questions"]
    simulation = call("POST", f"{root}/simulate", json=hypothetical)
    assert simulation["search_status"] == "FEASIBLE", simulation["search_reason"]
    assert simulation["explanation"], simulation["narration_error"]
    assert len(simulation["outage_windows"]) == 2
    assert simulation["active_plan_unchanged"] and simulation["alternatives"]
    for alternative in simulation["alternatives"]:
        assert panel not in {row["activity_id"] for row in alternative}
        assert keynote in {row["activity_id"] for row in alternative}
        for row in alternative:
            original = next(
                item for item in baseline["activities"] if item["id"] == row["activity_id"]
            )
            values = {key: field["after"] for key, field in row["fields"].items()}
            if values.get("room_id", original["room_id"]) == rooms["MAIN"]:
                starts = datetime.fromisoformat(values.get("starts_at", original["starts_at"]))
                ends = datetime.fromisoformat(values.get("ends_at", original["ends_at"]))
                assert starts >= datetime(2026, 12, 20, 17, tzinfo=UTC) or ends <= datetime(
                    2026, 12, 20, 15, tzinfo=UTC
                )
    assert call("GET", f"{root}/snapshot") == baseline

    with SessionLocal() as db:
        runs = db.scalars(select(AIExecution).where(AIExecution.request_id.in_(requests))).all()
        assert {row.role for row in runs if row.status == "ok"} == {
            "event_setup",
            "incident_analyst",
            "planning",
            "logistics",
            "scenario",
            "impact_narrator",
        }
        assert {(row.provider, row.model) for row in runs} == {("gemini", settings.gemini_model)}
        print(f"Live Gemini {settings.gemini_model}: {len(runs)} calls; all six roles validated.")


def test_live_draft_to_schedule_preserves_structured_requirements(client, monkeypatch):
    settings = Settings(ai_provider="gemini", ai_max_proposals=1)
    assert settings.gemini_api_key
    monkeypatch.setattr(planning, "get_settings", lambda: settings)
    headers = register(client, "gemini-draft-schedule@example.com")

    def post(path, body, *, version=None, expected=200):
        headers_with_version = {
            **headers,
            **({"If-Match": str(version)} if version is not None else {}),
        }
        for delay in (0, 5):
            if delay:
                sleep(delay)
            response = client.post(f"/api/v1{path}", headers=headers_with_version, json=body)
            if response.status_code != 503:
                break
        assert response.status_code == expected, response.text
        return response.json()

    initial = post(
        "/event-drafts/interpret",
        {
            "text": (
                "An Operations Summit in Tel Aviv. Include Opening Keynote, Technical Workshop 1, Technical Workshop 2, and Cybersecurity Panel. "
                "The opening keynote must finish before both workshops. The panel cannot overlap any other activity regardless of room. The workshops may run in parallel."
            )
        },
    )
    draft = initial["draft"]
    assert len(draft["activities"]) == 4 and draft["missing_fields"]
    first_ids = {row["title"]: row["draft_id"] for row in draft["activities"]}
    updated = post(
        f"/event-drafts/{initial['id']}/clarify",
        {
            "draft": draft,
            "base_version": initial["version"],
            "text": (
                "The exact venue is Tel Aviv Convention Center on 20 December 2026 from 09:00 to 18:00 Asia/Jerusalem. "
                "The keynote and the panel are 60 minutes each. Workshop 1 is 45 minutes for 40 people and Workshop 2 is 50 minutes for 35 people. "
                "Main Hall seats 300 and has built-in Wi-Fi. Room A and Room B seat 80 each. Maya is the AV technician; the portable projector is one equipment item."
            ),
        },
    )["draft"]
    assert {row["title"]: row["draft_id"] for row in updated["activities"]} == first_ids
    assert sorted(row["duration_minutes"] for row in updated["activities"]) == [45, 50, 60, 60]
    assert updated["venue"] == "Tel Aviv Convention Center" and updated["description"]
    main = next(item for item in updated["resource_placeholders"] if item["name"] == "Main Hall")
    assert main["kind"] == "ROOM" and main["capabilities"]
    assert any(
        item["kind"] == "STAFF" and item["roles"] for item in updated["resource_placeholders"]
    )
    assert not any(
        item["kind"] == "EQUIPMENT" and "wi-fi" in item["name"].lower()
        for item in updated["resource_placeholders"]
    )
    assert len(updated["planning_rules"]["dependencies"]) == 2
    assert (
        updated["planning_rules"]["exclusive_activity_ids"]
        or updated["planning_rules"]["non_overlap"]
    )

    event = post(
        "/events",
        {
            "name": updated["name"],
            "timezone": updated["timezone"],
            "starts_at": updated["starts_at"],
            "ends_at": updated["ends_at"],
            "planning_rules": updated["planning_rules"],
            "resources": [
                {
                    "code": "ROOM-" + str(i),
                    "kind": "ROOM",
                    "capacity": row["capacity"],
                    "name": row["name"],
                    "capabilities": row["capabilities"],
                }
                for i, row in enumerate(updated["resource_placeholders"])
                if row["kind"] == "ROOM" and row["capacity"]
            ],
            "activities": [
                {
                    "code": row["draft_id"],
                    "title": row["title"],
                    "duration_minutes": row["duration_minutes"],
                    "expected_attendance": row["attendance"] or 0,
                }
                for row in updated["activities"]
            ],
        },
        expected=201,
    )
    root = f"/events/{event['id']}"
    initial_snapshot = client.get(f"/api/v1{root}/snapshot", headers=headers).json()
    intent = post(
        f"{root}/schedule/plan",
        {
            "text": "Choose the time and room for each activity automatically. The panel must never overlap other sessions, even in other rooms. The two workshops may run at the same time."
        },
        version=event["version"],
    )
    assert intent["status"] == "FEASIBLE", intent
    preview = intent["proposals"][0]
    assert preview["validation"]["feasible"] and preview["explanation"]
    assert client.get(f"/api/v1{root}/snapshot", headers=headers).json() == initial_snapshot
    post(f"/schedule-proposals/{preview['id']}/approve", {"base_version": event["version"]})
    scheduled = client.get(f"/api/v1{root}/snapshot", headers=headers).json()
    keyed = {row["title"]: row for row in scheduled["activities"]}
    keynote, panel = keyed["Opening Keynote"], keyed["Cybersecurity Panel"]
    for title, row in keyed.items():
        if "Workshop" in title:
            assert keynote["ends_at"] <= row["starts_at"]
        if row is not panel:
            assert row["ends_at"] <= panel["starts_at"] or panel["ends_at"] <= row["starts_at"]
    assert scheduled["validation"]["feasible"]
    print(
        "Live draft and schedule: protected precedence, cross-room exclusivity, automatic timing and explicit approval."
    )
