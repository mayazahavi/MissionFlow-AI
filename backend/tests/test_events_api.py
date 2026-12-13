from __future__ import annotations

from fastapi.testclient import TestClient


def test_event_version_precondition(
    client: TestClient, manager_headers: dict[str, str], event_id: str
) -> None:
    missing = client.patch(
        f"/api/v1/events/{event_id}",
        headers=manager_headers,
        json={"name": "NOVA / Updated"},
    )
    assert missing.status_code == 428

    stale_headers = {**manager_headers, "If-Match": "6"}
    stale = client.patch(
        f"/api/v1/events/{event_id}",
        headers=stale_headers,
        json={"name": "NOVA / Updated"},
    )
    assert stale.status_code == 409

    current_headers = {**manager_headers, "If-Match": "7"}
    updated = client.patch(
        f"/api/v1/events/{event_id}",
        headers=current_headers,
        json={"name": "NOVA / Updated"},
    )
    assert updated.status_code == 200
    assert updated.json()["version"] == 8


def test_invalid_event_dates_never_persist(
    client: TestClient, manager_headers: dict[str, str]
) -> None:
    before = len(client.get("/api/v1/events", headers=manager_headers).json())
    response = client.post(
        "/api/v1/events",
        headers=manager_headers,
        json={
            "name": "Invalid timeline",
            "starts_at": "2026-12-05T12:00:00Z",
            "ends_at": "2026-12-05T11:00:00Z",
        },
    )
    assert response.status_code == 422
    assert len(client.get("/api/v1/events", headers=manager_headers).json()) == before


def test_authentication_and_request_context_are_enforced(client: TestClient) -> None:
    request_id = "test-correlation-id"
    denied = client.get("/api/v1/events", headers={"X-Request-ID": request_id})
    assert denied.status_code == 401
    assert denied.headers["X-Request-ID"] == request_id
    assert float(denied.headers["X-Process-Time-Ms"]) >= 0
