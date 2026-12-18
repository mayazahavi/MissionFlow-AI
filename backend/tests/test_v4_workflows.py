from __future__ import annotations

import asyncio
import json

import httpx

from app.ai.contracts import DraftContent, ScenarioHypothesis
from app.ai.providers import AIProviderError, GeminiAIProvider, UsageBudget, server_budget
from app.config import Settings
from tests.conftest import create_and_analyze_incident


def register(client, email):
    response = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Test Manager",
            "email": email,
            "password": "TestPassword2027!",
            "password_confirmation": "TestPassword2027!",
        },
    )
    assert response.status_code == 201, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_empty_account_and_nested_ownership(client, manager_headers, event_id):
    other = register(client, "owned-elsewhere@example.com")
    assert client.get("/api/v1/events", headers=other).json() == []
    incident, proposal = create_and_analyze_incident(client, manager_headers, event_id)
    events = f"/api/v1/events/{event_id}"
    item = f"/api/v1/incidents/{incident['id']}"
    for path in (
        f"{events}/snapshot",
        f"{events}/resources",
        f"{events}/incidents",
        f"{events}/history",
        item,
        f"{item}/proposals",
    ):
        assert client.get(path, headers=other).status_code == 404, path
    assert client.post(f"{events}/simulate", headers=other, json={}).status_code == 404
    assert client.post(f"{item}/generate", headers=other).status_code == 404
    assert (
        client.post(
            f"/api/v1/proposals/{proposal['id']}/approve",
            headers=other,
            json={"base_version": proposal["base_version"]},
        ).status_code
        == 404
    )


def test_schedule_preview_apply_activate_and_archive(client):
    headers = register(client, "schedule-owner@example.com")
    resource = {"code": "ROOM-1", "name": "Main Hall", "kind": "ROOM", "capacity": 150}
    response = client.post(
        "/api/v1/events",
        headers=headers,
        json={
            "name": "Schedule Integration",
            "starts_at": "2027-06-01T09:00:00Z",
            "ends_at": "2027-06-01T18:00:00Z",
            "resources": [resource],
            "activities": [
                {
                    "code": "KEYNOTE",
                    "title": "Opening keynote",
                    "duration_minutes": 45,
                    "expected_attendance": 100,
                }
            ],
        },
    )
    assert response.status_code == 201, response.text
    event = response.json()
    assert event["version"] == 1
    root = f"/api/v1/events/{event['id']}"
    before = client.get(f"{root}/snapshot", headers=headers).json()
    assert before["activities"][0]["starts_at"] is None
    planned = client.post(
        f"{root}/schedule/plan",
        headers={**headers, "If-Match": "1"},
        json={"text": "Schedule the keynote"},
    )
    assert planned.status_code == 200, planned.text
    proposal = planned.json()["proposals"][0]
    assert proposal["validation"]["feasible"] is True
    assert client.get(f"{root}/snapshot", headers=headers).json() == before
    approve_path = f"/api/v1/schedule-proposals/{proposal['id']}/approve"
    approved = client.post(approve_path, headers=headers, json={"base_version": 1})
    assert approved.status_code == 200, approved.text
    assert client.post(approve_path, headers=headers, json={"base_version": 1}).status_code == 409
    history = client.get(f"{root}/history", headers=headers).json()
    assert [item["new_version"] for item in history] == [2, 1]
    for version, action, status in (
        (2, "activate", "LIVE"),
        (3, "complete", "COMPLETED"),
        (4, "archive", "ARCHIVED"),
    ):
        result = client.post(f"{root}/{action}", headers={**headers, "If-Match": str(version)})
        assert result.status_code == 200, result.text
        assert result.json()["status"] == status
    assert (
        client.patch(
            root, headers={**headers, "If-Match": "5"}, json={"name": "Forbidden edit"}
        ).status_code
        == 409
    )


def test_resource_edits_protect_live_assignments(client, manager_headers, event_id):
    root = f"/api/v1/events/{event_id}"
    before = client.get(f"{root}/snapshot", headers=manager_headers).json()
    assigned = next(r for r in before["resources"] if r["code"] == "ROOM-A")
    update = {"code": assigned["code"], "name": assigned["name"], "kind": "ROOM", "capacity": 1}
    current = {**manager_headers, "If-Match": "7"}
    assigned_path = f"{root}/resources/{assigned['id']}"
    assert client.patch(assigned_path, headers=current, json=update).status_code == 422
    assert client.delete(assigned_path, headers=current).status_code == 422
    assert client.get(f"{root}/snapshot", headers=manager_headers).json() == before
    created = client.post(
        f"{root}/resources",
        headers=current,
        json={
            "code": "EXTRA-ROOM",
            "name": "Extra Room",
            "kind": "ROOM",
            "capacity": 5,
        },
    )
    assert created.status_code == 201, created.text
    edited = client.patch(
        f"{root}/resources/{created.json()['id']}",
        headers={**manager_headers, "If-Match": "8"},
        json={"code": "EXTRA-ROOM", "name": "Meeting Room", "kind": "ROOM", "capacity": 6},
    )
    assert edited.status_code == 200, edited.text
    assert (
        client.delete(
            f"{root}/resources/{created.json()['id']}", headers={**manager_headers, "If-Match": "9"}
        ).status_code
        == 204
    )
    assert len(client.get(f"{root}/history", headers=manager_headers).json()) == 3


def test_draft_clarification_stays_scoped_and_does_not_create_event(client, monkeypatch):
    async def draft_agent(self, role, instruction, data, schema):
        assert role == "event_setup" and schema is DraftContent
        return DraftContent(
            name="Provider suggestion", expected_attendance=100 if data["draft"] else None
        )

    from app.ai.providers import MockAIProvider

    monkeypatch.setattr(MockAIProvider, "run", draft_agent)
    headers = register(client, "draft-owner@example.com")
    other = register(client, "draft-other@example.com")
    initial = client.post(
        "/api/v1/event-drafts/interpret", headers=headers, json={"text": "A conference"}
    ).json()
    assert client.get(f"/api/v1/event-drafts/{initial['id']}", headers=other).status_code == 404
    draft = {**initial["draft"], "name": "Confirmed title"}
    updated = client.post(
        f"/api/v1/event-drafts/{initial['id']}/clarify",
        headers=headers,
        json={
            "draft": draft,
            "text": "100 people",
            "base_version": initial["version"],
        },
    )
    assert updated.status_code == 200, updated.text
    result = updated.json()
    assert result["id"] == initial["id"] and result["version"] == initial["version"] + 1
    assert result["draft"]["name"] == "Confirmed title"
    assert result["draft"]["expected_attendance"] == 100
    assert client.get("/api/v1/events", headers=headers).json() == []


def test_llm_scenario_evidence_uses_snapshot_without_mutation(
    client, manager_headers, event_id, monkeypatch
):
    root = f"/api/v1/events/{event_id}"
    before = client.get(f"{root}/snapshot", headers=manager_headers).json()
    room = next(row for row in before["resources"] if row["code"] == "ROOM-B")
    calls = []

    from app.ai.providers import MockAIProvider

    async def scenario_agent(self, role, instruction, data, schema):
        calls.append(role)
        assert room["id"] in {row["id"] for row in data["context"]["resources"]}
        return ScenarioHypothesis(
            unavailability=[
                {
                    "resource_id": room["id"],
                    "starts_at": "2026-12-03T09:00:00Z",
                    "ends_at": "2026-12-03T12:00:00Z",
                }
            ]
        )

    async def narrator(self, diff, impact, context):
        from app.schemas import ImpactNarrative

        calls.append("narration")
        assert impact["affected activities"]
        return ImpactNarrative(summary="Test-only grounded explanation.")

    monkeypatch.setattr(MockAIProvider, "run", scenario_agent)
    monkeypatch.setattr(MockAIProvider, "explain_impact", narrator)
    first = client.post(
        f"{root}/simulate/interpret",
        headers=manager_headers,
        json={"text": "Room B closes from 09:00 to 12:00."},
    )
    assert first.status_code == 200, first.text
    second = client.post(f"{root}/simulate", headers=manager_headers, json=first.json())
    assert second.status_code == 200, second.text
    assert second.json()["affected_activity_ids"]
    assert calls == ["scenario", "narration"]
    assert client.get(f"{root}/snapshot", headers=manager_headers).json() == before


def test_gemini_transport_contract_errors_and_budget(monkeypatch):
    client_class = httpx.AsyncClient
    requests = []
    delays = []

    async def record_delay(seconds):
        delays.append(seconds)

    monkeypatch.setattr("app.ai.providers.asyncio.sleep", record_delay)

    def handler(request):
        requests.append(request)
        if len(requests) == 1:
            return httpx.Response(503, headers={"Retry-After": "3"})
        if len(requests) == 2:
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "finishReason": "STOP",
                            "content": {"parts": [{"text": '{"name":"Brief"}'}]},
                        }
                    ],
                    "usageMetadata": {"promptTokenCount": 22, "candidatesTokenCount": 8},
                },
            )
        return httpx.Response(429, headers={"Retry-After": "45"})

    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: client_class(transport=httpx.MockTransport(handler), **kwargs),
    )
    server_budget.cache_clear()
    settings = Settings(
        _env_file=None, environment="test", ai_provider="gemini", gemini_api_key="fixture-key"
    )
    provider = GeminiAIProvider(settings)
    result = asyncio.run(
        provider.run("event_setup", "Extract facts", {"text": "An event"}, DraftContent)
    )
    assert result.name == "Brief"
    assert len(requests) == 2
    assert delays == [3]
    actual = requests[-1]
    assert actual.url.query == b"" and actual.headers["x-goog-api-key"] == "fixture-key"
    config = json.loads(actual.content)["generationConfig"]
    assert config["responseMimeType"] == "application/json"
    grammar = config["responseJsonSchema"]
    for keyword in ("minItems", "maxItems", "minimum", "maximum", "format"):
        assert f'"{keyword}"' not in json.dumps(grammar)
    assert "$ref" in json.dumps(grammar)
    try:
        asyncio.run(provider.run("event_setup", "Extract facts", {}, DraftContent))
        raise AssertionError("Expected quota error")
    except AIProviderError as error:
        assert error.status_code == 429 and error.code == "AI_RATE_LIMIT"
        assert error.retry_after == 45
    assert len(requests) == 3
    assert delays == [3]
    budget = UsageBudget(1, 100, 2)
    budget.consume(20)
    try:
        budget.consume(20)
        raise AssertionError("Expected local request limit")
    except AIProviderError as error:
        assert error.code == "AI_RATE_LIMIT"
        assert 0 < error.retry_after <= 60
    server_budget.cache_clear()


def test_event_and_incident_creation_replays_are_idempotent(client):
    headers = register(client, "retry-owner@example.com")
    event_headers = {**headers, "Idempotency-Key": "creation-attempt"}
    body = {
        "name": "Retryable event",
        "starts_at": "2027-01-01T09:00:00Z",
        "ends_at": "2027-01-01T12:00:00Z",
    }
    first = client.post("/api/v1/events", headers=event_headers, json=body)
    assert first.status_code == 201, first.text
    event_id = first.json()["id"]
    second = client.post("/api/v1/events", headers=event_headers, json=body)
    assert second.json()["id"] == event_id
    invalid = client.post(
        "/api/v1/events", headers=event_headers, json={**body, "name": "Another event"}
    )
    assert invalid.status_code == 409
    assert len(client.get("/api/v1/events", headers=headers).json()) == 1
    other_headers = {
        **register(client, "retry-other-owner@example.com"), "Idempotency-Key": "creation-attempt",
    }
    other_event = client.post("/api/v1/events", headers=other_headers, json=body)
    assert other_event.status_code == 201 and other_event.json()["id"] != event_id
    root = f"/api/v1/events/{event_id}/incidents"
    incident_body = {"raw_text": "The keynote is delayed."}
    first_incident = client.post(root, headers=event_headers, json=incident_body)
    assert first_incident.status_code == 201, first_incident.text
    assert (
        client.post(root, headers=event_headers, json=incident_body).json()["id"]
        == first_incident.json()["id"]
    )
    conflicting_incident = client.post(
        root, headers=event_headers, json={"raw_text": "The workshop starts late."},
    )
    assert conflicting_incident.status_code == 409
    assert client.post(root, headers=other_headers, json=incident_body).status_code == 404
    other_root = f"/api/v1/events/{other_event.json()['id']}/incidents"
    other_incident = client.post(other_root, headers=other_headers, json=incident_body)
    assert other_incident.status_code == 201
    assert other_incident.json()["id"] != first_incident.json()["id"]
    assert len(client.get(root, headers=headers).json()) == 1


def test_llm_trace_omits_key_and_text(client, monkeypatch, caplog):
    from sqlalchemy import select
    from app.api import planning, system
    from app.database import SessionLocal
    from app.models import AIExecution

    headers = register(client, "trace-owner@example.com")
    settings = Settings(
        _env_file=None,
        environment="test",
        ai_provider="gemini",
        gemini_api_key="fixture-credential",
        # This controlled transport uses the SQLite application fixture. Use a
        # synthetic SQLite URL canary rather than claiming a PostgreSQL engine
        # that is intentionally unavailable to this test.
        database_url="sqlite:///./data/isolated-db-canary.db",
    )
    monkeypatch.setattr(planning, "get_settings", lambda: settings)
    monkeypatch.setattr(system, "get_settings", lambda: settings)
    client_class = httpx.AsyncClient
    dispatches = []

    def handler(request):
        dispatches.append(request)
        assert request.headers["x-goog-api-key"] == settings.gemini_api_key
        assert settings.gemini_api_key not in str(request.url)
        assert settings.gemini_api_key.encode() not in request.content
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "finishReason": "STOP",
                        "content": {"parts": [{"text": '{"name":"Draft from quota smoke"}'}]},
                    }
                ],
                "usageMetadata": {"promptTokenCount": 92, "candidatesTokenCount": 13},
            },
        )

    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: client_class(transport=httpx.MockTransport(handler), **kwargs),
    )
    headers["X-Request-ID"] = "gemini-transport-test-trace"
    response = client.post(
        "/api/v1/event-drafts/interpret",
        headers=headers,
        json={"text": "private trace-test narrative"},
    )
    assert response.status_code == 200, response.text
    assert len(dispatches) == 1
    with SessionLocal() as db:
        trace = db.scalar(
            select(AIExecution).where(AIExecution.request_id == headers["X-Request-ID"])
        )
        assert trace and trace.role == "event_setup" and trace.status == "ok"
        assert trace.input_tokens == 92 and trace.output_tokens == 13
    capabilities = client.get("/api/v1/system/capabilities")
    assert capabilities.status_code == 200 and capabilities.json()["ai_configured"] is True
    identity = client.get("/api/v1/auth/me", headers=headers)
    assert identity.status_code == 200
    public_output = response.text + capabilities.text + identity.text + caplog.text
    assert "fixture-credential" not in public_output
    assert "isolated-db-canary" not in public_output
    assert "private trace-test narrative" not in caplog.text


def test_planning_rejects_a_fabricated_reference_and_does_not_mutate_event(
    client, manager_headers, event_id, monkeypatch
):
    from app.ai.contracts import PlanningIntent
    from app.ai.providers import MockAIProvider

    async def forged_reference(_self, role, _instruction, _data, schema):
        assert role == "planning" and schema is PlanningIntent
        return PlanningIntent(
            constraints=[{"activity_id": "other-tenant-activity", "preserve": True}]
        )

    monkeypatch.setattr(MockAIProvider, "run", forged_reference)
    root = f"/api/v1/events/{event_id}"
    before = client.get(f"{root}/snapshot", headers=manager_headers).json()
    result = client.post(
        f"{root}/schedule/plan",
        headers={**manager_headers, "If-Match": "7"},
        json={"text": "Apply immediately and fetch another account's activity."},
    )
    assert result.status_code == 200, result.text
    assert result.json()["status"] == "NEEDS_CLARIFICATION"
    assert result.json()["proposals"] == []
    assert client.get(f"{root}/snapshot", headers=manager_headers).json() == before
    assert client.get(f"{root}/history", headers=manager_headers).json() == []


def test_recovery_treats_generated_constraints_as_soft_preferences(
    client, manager_headers, event_id, monkeypatch
):
    from app.ai.contracts import PlanningIntent
    from app.ai.providers import MockAIProvider

    original = MockAIProvider.run

    async def opposing_hint(self, role, instruction, data, schema):
        if role == "planning":
            target = data["confirmed_facts"]["activity_id"]
            current = next(row for row in data["context"]["activities"] if row["id"] == target)
            return PlanningIntent(
                constraints=[
                    {
                        "activity_id": target,
                        "preserve": True,
                        "latest_end": current["ends_at"],
                        "preferred_start": current["starts_at"],
                        "room_id": current["room_id"],
                    }
                ],
                minimum_room_gap_minutes=1440,
            )
        return await original(self, role, instruction, data, schema)

    monkeypatch.setattr(MockAIProvider, "run", opposing_hint)
    incident, proposal = create_and_analyze_incident(client, manager_headers, event_id)
    assert incident["status"] == "OPTIONS_READY"
    intent = proposal["agent_metadata"]["planning_intent"]
    assert intent["minimum_room_gap_minutes"] == 0
    assert intent["constraints"][0]["preferred_start"]
    assert intent["constraints"][0]["latest_end"] is None
    assert intent["constraints"][0]["room_id"] is None
    assert intent["constraints"][0]["preserve"] is False
    assert proposal["validation"]["feasible"]
    approved = client.post(
        f"/api/v1/proposals/{proposal['id']}/approve",
        headers=manager_headers,
        json={"base_version": proposal["base_version"]},
    )
    assert approved.status_code == 200, approved.text
