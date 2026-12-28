import json
from zoneinfo import ZoneInfo

import pytest

from app.ai.providers import GeminiAIProvider
from app.config import get_settings
from app.models import Event, EventStatus, Incident, IncidentStatus, ResourceKind

URL = "/api/v1/assistant"


@pytest.fixture
def calls(monkeypatch):
    sent = []

    async def generate(self, instruction, prompt, schema, timeout):
        sent.append((instruction, json.loads(prompt)))
        return schema(answer="Review the activities.", destination="schedule"), {}

    settings = get_settings().model_copy(
        update={"ai_provider": "gemini", "gemini_api_key": "test-only", "ai_max_retries": 1}
    )
    monkeypatch.setattr("app.api.planning.get_settings", lambda: settings)
    monkeypatch.setattr(GeminiAIProvider, "_generate", generate)
    return sent


def test_assistant_requires_owned_scope(client, manager_headers, viewer_headers, event_id, calls):
    question = {"page": "Schedule", "question": "What is next?", "event_id": event_id}
    assert client.post(URL, json=question).status_code == 401
    assert client.post(URL, headers=viewer_headers, json=question).status_code == 403
    assert (
        client.post(URL, headers=manager_headers, json={**question, "history": [{}]}).status_code
        == 422
    )
    assert (
        client.post(URL, headers=manager_headers, json={**question, "question": " "}).status_code
        == 422
    )
    assert (
        client.post(URL, headers=manager_headers, json={**question, "role": "admin"}).status_code
        == 422
    )

    password = "IsolatedWorkspaceTest123!"
    login = client.post(
        "/api/v1/auth/register",
        json={
            "email": "another-owner@example.com",
            "full_name": "Another Manager",
            "password": password,
            "password_confirmation": password,
        },
    )
    other = {"Authorization": f"Bearer {login.json()['access_token']}"}
    assert client.post(URL, headers=other, json=question).status_code == 404
    assert not calls
    reply = client.post(URL, headers=other, json={"page": "My Events", "question": "Any events?"})
    assert reply.status_code == 200
    assert reply.json()["destination"] == "none"
    assert calls[0][1]["workspace"]["total_events"] == 0
    assert calls[0][1]["workspace"]["events_latest_start_first"] == []


def test_current_facts_and_follow_up(client, manager_headers, event_id, db_session, calls):
    event = db_session.get(Event, event_id)
    event.status = EventStatus.READY
    event.validated_version = None
    event.description = "private description"
    room = next(item for item in event.resources if item.kind == ResourceKind.ROOM)
    begin = event.starts_at
    db_session.add(
        Incident(
            event_id=event.id,
            reported_by_id=event.created_by_id,
            status=IncidentStatus.RESOLVED,
            raw_text="private incident text",
            confirmed_facts={
                "unavailability": {
                    "resource_id": room.id,
                    "starts_at": begin.isoformat(),
                    "ends_at": event.ends_at.isoformat(),
                }
            },
        )
    )
    db_session.commit()
    path = f"/api/v1/events/{event_id}/snapshot"
    before = client.get(path, headers=manager_headers).json()
    payload = {
        "question": "ומה עכשיו?",
        "page": "Schedule",
        "event_id": event_id,
        "guide": "Select AI Planner.",
        "history": [
            {
                "question": "Answer in Hebrew. Is my room available?",
                "answer": "בדקי את זמינות החדר.",
            }
        ],
    }
    result = client.post(URL, headers=manager_headers, json=payload)
    assert result.status_code == 200, result.text
    assert result.json()["destination"] == "schedule"
    assert len(calls) == 1
    instruction, data = calls[0]
    assert "in Hebrew" in instruction
    assert data["conversation"] == payload["history"]
    assert data["page_guide"] == payload["guide"]
    current = data["workspace"]["current_event"]
    assert current["status"] == "Draft"
    assert current["open_incident_count"] == 0
    assert current["approved_outages"][0]["resource"] == room.name
    assert current["approved_outages"][0]["from"] == begin.astimezone(
        ZoneInfo(event.timezone)
    ).strftime("%Y-%m-%d %H:%M")
    assert current["schedule_feasible"] == before["validation"]["feasible"]
    assert "private" not in str(data)
    assert room.id not in str(data) and event.id not in str(data)
    assert client.get(path, headers=manager_headers).json() == before


@pytest.mark.parametrize("failure, status", [("timeout", 504), ("invalid", 422)])
def test_one_attempt_per_turn(client, manager_headers, calls, monkeypatch, failure, status):
    async def generate(self, instruction, prompt, schema, timeout):
        calls.append(failure)
        if failure == "timeout":
            raise TimeoutError
        return schema.model_validate(
            {"answer": "Message", "destination": "https://example.com"}
        ), {}

    monkeypatch.setattr(GeminiAIProvider, "_generate", generate)
    response = client.post(
        URL, headers=manager_headers, json={"page": "My Events", "question": "Help"}
    )
    assert response.status_code == status
    assert calls == [failure]
