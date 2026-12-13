from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import create_and_analyze_incident, resolve_report


def test_hebrew_incident_is_stored(
    client: TestClient, manager_headers: dict[str, str], event_id: str
) -> None:
    response = client.post(
        f"/api/v1/events/{event_id}/incidents",
        headers=manager_headers,
        json={"raw_text": "מרצה הפתיחה מאחר ב-30 דקות והפאנל חייב להתחיל בזמן"},
    )
    assert response.status_code == 201
    assert response.json()["status"] == "OPEN"
    assert "מרצה" in response.json()["raw_text"]

    analyzed, _ = resolve_report(client, manager_headers, response.json()["id"])
    assert analyzed["status"] == "OPTIONS_READY"


def test_no_schedule_change_before_approval(
    client: TestClient, manager_headers: dict[str, str], event_id: str
) -> None:
    before = client.get(f"/api/v1/events/{event_id}/snapshot", headers=manager_headers).json()
    create_and_analyze_incident(client, manager_headers, event_id)
    after = client.get(f"/api/v1/events/{event_id}/snapshot", headers=manager_headers).json()
    assert before["event"]["version"] == after["event"]["version"]
    assert before["activities"] == after["activities"]


def test_ambiguous_incident_requests_clarification(
    client: TestClient, manager_headers: dict[str, str], event_id: str
) -> None:
    incident = client.post(
        f"/api/v1/events/{event_id}/incidents",
        headers=manager_headers,
        json={"raw_text": "Something is delayed."},
    ).json()
    analyzed = client.post(f"/api/v1/incidents/{incident['id']}/analyze", headers=manager_headers)
    assert analyzed.status_code == 200
    assert analyzed.json()["incident"]["status"] == "NEEDS_CLARIFICATION"
    assert analyzed.json()["proposals"] == []
