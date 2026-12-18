import json
from datetime import UTC, datetime

import httpx
import pytest

from app.ai.contracts import IncidentExtraction, IncidentFacts, Unavailability
from app.ai.incident_facts import ground_incident, resolve_outage_window, speaker_delay_start
from app.ai.providers import server_budget
from app.api import planning
from app.config import Settings
from app.models import Activity, Event


def event(start="2026-12-20T17:22:00+02:00", end="2026-12-20T21:00:00+02:00"):
    return Event(
        timezone="Asia/Jerusalem",
        starts_at=datetime.fromisoformat(start),
        ends_at=datetime.fromisoformat(end),
    )


@pytest.mark.parametrize(
    ("start", "end", "expected_start"),
    [
        ("17:00", "19:00", 15),
        ("2026-12-20T17:00", "19:00", 15),
        ("2026-12-20T16:00Z", "2026-12-20T17:00:00Z", 16),
    ],
)
def test_outage_times_are_normalized(start, end, expected_start):
    window, problem = resolve_outage_window(event(), start, end)
    assert problem is None
    assert window == (
        datetime(2026, 12, 20, expected_start, tzinfo=UTC),
        datetime(2026, 12, 20, 17, tzinfo=UTC),
    )


def test_overnight_outage_maps_across_midnight():
    window, problem = resolve_outage_window(
        event("2026-12-20T22:30+02:00", "2026-12-21T03:00+02:00"), "23:00", "01:00"
    )
    assert problem is None
    assert window == (
        datetime(2026, 12, 20, 21, tzinfo=UTC),
        datetime(2026, 12, 20, 23, tzinfo=UTC),
    )


@pytest.mark.parametrize("report", [
    "Workshop cannot start before 11:30 in the event time zone.",
    "Workshop can't start before 11:30 in the event time zone.",
    "Workshop לא יכולה להתחיל לפני 11:30 בשעון המקומי של האירוע.",
])
def test_speaker_delay_accepts_grounded_absolute_arrival_without_relative_minutes(report):
    fixture = event("2027-05-20T09:00:00+03:00", "2027-05-20T17:00:00+03:00")
    original = datetime(2027, 5, 20, 7, tzinfo=UTC)
    fixture.activities.append(Activity(id="workshop", title="Workshop", starts_at=original))
    extraction = IncidentExtraction(type="SPEAKER_DELAY", activity_id="workshop")
    facts = ground_incident(fixture, extraction, {
        "activities": [{"id": "workshop", "title": "Workshop"}], "resources": [],
    }, report=report)
    earliest = datetime(2027, 5, 20, 8, 30, tzinfo=UTC)
    assert facts.delay_minutes is None and not facts.clarification_questions
    assert speaker_delay_start(original, facts) == earliest
    assert speaker_delay_start(original, facts.model_copy(update={"delay_minutes": 20})) == earliest
    relative = facts.model_copy(update={"delay_minutes": 100})
    assert speaker_delay_start(original, relative).minute == 40
    assert speaker_delay_start(earliest, facts) is None


@pytest.mark.parametrize(
    ("fixture", "start", "end", "question"),
    [
        (event(), "17:30", None, "start and end"),
        (event(), "25:00", "19:00", "start and end"),
        (event(), "2026-12-20T19:00", "2026-12-20T17:00", "end after"),
        (event(), "2026-12-21T17:00", "2026-12-21T19:00", "operating window"),
        (event(end="2026-12-21T21:00+02:00"), "17:00", "19:00", "which date"),
        (
            event("2026-10-24T22:00+03:00", "2026-10-25T04:00+02:00"),
            "01:30",
            "03:00",
            "clock change",
        ),
        (
            event("2026-03-27T00:00+02:00", "2026-03-27T08:00+03:00"),
            "02:30",
            "04:00",
            "clock change",
        ),
    ],
)
def test_unclear_outage_requires_clarification(fixture, start, end, question):
    window, problem = resolve_outage_window(fixture, start, end)
    assert window is None and question in problem.lower()


def test_report_references_are_grounded_and_persisted_facts_remain_strict():
    extraction = IncidentExtraction.model_validate(
        {
            "type": "ROOM_UNAVAILABLE",
            "activity_id": "KEYNOTE",
            "preserve_activity_ids": ["Panel", "p-1"],
            "unavailability": {
                "resource_id": "  main HALL  ",
                "starts_at": "17:00",
                "ends_at": "19:00",
            },
        }
    )
    context = {
        "activities": [
            {"id": "a-1", "code": "KEYNOTE", "title": "Keynote"},
            {"id": "p-1", "title": "Panel"},
        ],
        "resources": [
            {"id": "room-1", "name": "Main Hall", "kind": "ROOM"},
            {"id": "staff-1", "name": "Main Hall", "kind": "STAFF"},
        ],
    }
    grounded = ground_incident(event(), extraction, context)
    assert grounded.activity_id == "a-1" and grounded.preserve_activity_ids == ["p-1"]
    assert (
        grounded.unavailability.resource_id == "room-1" and grounded.clarification_questions == []
    )
    assert IncidentFacts.model_validate_json(grounded.model_dump_json()) == grounded
    with pytest.raises(ValueError, match="datetime"):
        Unavailability.model_validate(
            {"resource_id": "room-1", "starts_at": "17:00", "ends_at": "19:00"}
        )

    context["resources"].append({"id": "room-2", "name": "Main Hall", "kind": "ROOM"})
    extraction.preserve_activity_ids.append("fabricated-id")
    facts = ground_incident(event(), extraction, context)
    assert facts.unavailability is None and facts.preserve_activity_ids == ["p-1"]
    assert len(facts.clarification_questions) == 2


def test_invalid_provider_result_can_be_retried_on_same_saved_report(
    client, manager_headers, event_id, monkeypatch, caplog
):
    settings = Settings(_env_file=None, ai_provider="gemini", gemini_api_key="test-key-redact")
    monkeypatch.setattr(planning, "get_settings", lambda: settings)
    original = httpx.AsyncClient
    payloads = []
    events = f"/api/v1/events/{event_id}"
    snapshot = client.get(f"{events}/snapshot", headers=manager_headers).json()
    activity = snapshot["activities"][0]

    def reply(request):
        payloads.append(json.loads(request.content))
        result = {"type": "SPEAKER_DELAY", "activity_id": activity["id"], "delay_minutes": 20}
        if len(payloads) < 3:
            result["delay_minutes"] = "malformed-body-redact"
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {"finishReason": "STOP", "content": {"parts": [{"text": json.dumps(result)}]}}
                ]
            },
        )

    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: original(transport=httpx.MockTransport(reply), **kwargs),
    )
    server_budget.cache_clear()
    try:
        created = client.post(
            f"{events}/incidents",
            headers=manager_headers,
            json={"raw_text": "report-text-redact: The speaker is late."},
        )
        incident_id = created.json()["id"]
        path = f"/api/v1/incidents/{incident_id}"
        failed = client.post(f"{path}/interpret", headers=manager_headers)
        assert failed.status_code == 422 and failed.json()["detail"]["code"] == "AI_OUTPUT_INVALID"
        assert client.get(path, headers=manager_headers).json()["status"] == "FAILED"
        assert (
            len(payloads) == 2
            and "delay_minutes" in payloads[1]["systemInstruction"]["parts"][0]["text"]
        )

        repaired = client.post(
            f"{path}/clarify", headers=manager_headers, json={"text": "The delay is 20 minutes."}
        )
        assert repaired.status_code == 200, repaired.text
        incident = repaired.json()["incident"]
        assert incident["id"] == incident_id and incident["status"] == "REVIEW_REQUIRED"
        assert (
            incident["error_message"] is None and incident["interpretation"]["delay_minutes"] == 20
        )
        assert len(client.get(f"{events}/incidents", headers=manager_headers).json()) == 1
        assert client.get(f"{events}/snapshot", headers=manager_headers).json() == snapshot
        assert all(
            secret not in caplog.text
            for secret in ("test-key-redact", "malformed-body-redact", "report-text-redact")
        )
    finally:
        server_budget.cache_clear()
