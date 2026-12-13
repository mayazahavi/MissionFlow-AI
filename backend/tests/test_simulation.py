from __future__ import annotations

from fastapi.testclient import TestClient


def test_what_if_is_isolated(
    client: TestClient, manager_headers: dict[str, str], event_id: str
) -> None:
    snapshot = client.get(f"/api/v1/events/{event_id}/snapshot", headers=manager_headers).json()
    room_b = next(item for item in snapshot["resources"] if item["code"] == "ROOM-B")
    version = snapshot["event"]["version"]
    activities_before = snapshot["activities"]
    simulated = client.post(
        f"/api/v1/events/{event_id}/simulate",
        headers=manager_headers,
        json={
            "room_closures": [
                {
                    "room_id": room_b["id"],
                    "starts_at": "2026-12-03T09:00:00Z",
                    "ends_at": "2026-12-03T12:00:00Z",
                }
            ]
        },
    )
    assert simulated.status_code == 200, simulated.text
    assert simulated.json()["isolated"] is True
    assert simulated.json()["active_plan_unchanged"] is True
    assert any(
        item["rule_id"] == "SIM_ROOM_UNAVAILABLE"
        for item in simulated.json()["validation"]["violations"]
    )
    after = client.get(f"/api/v1/events/{event_id}/snapshot", headers=manager_headers).json()
    assert after["event"]["version"] == version
    assert after["activities"] == activities_before
