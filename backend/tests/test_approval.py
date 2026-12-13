from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import update

from app.models import Proposal
from tests.conftest import create_and_analyze_incident


def test_valid_approval_writes_one_audit(
    client: TestClient, manager_headers: dict[str, str], event_id: str
) -> None:
    _, proposal = create_and_analyze_incident(client, manager_headers, event_id)
    approved = client.post(
        f"/api/v1/proposals/{proposal['id']}/approve",
        headers=manager_headers,
        json={"base_version": proposal["base_version"]},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["previous_version"] == 7
    assert approved.json()["new_version"] == 8

    snapshot = client.get(f"/api/v1/events/{event_id}/snapshot", headers=manager_headers).json()
    history = client.get(f"/api/v1/events/{event_id}/history", headers=manager_headers).json()
    assert snapshot["event"]["version"] == 8
    assert snapshot["validation"]["feasible"] is True
    assert len(history) == 1
    assert history[0]["proposal_id"] == proposal["id"]
    assert history[0]["old_version"] == 7
    assert history[0]["new_version"] == 8


def test_stale_proposal_is_rejected_without_second_audit(
    client: TestClient, manager_headers: dict[str, str], event_id: str
) -> None:
    _, proposal = create_and_analyze_incident(client, manager_headers, event_id)
    first = client.post(
        f"/api/v1/proposals/{proposal['id']}/approve",
        headers=manager_headers,
        json={"base_version": 7},
    )
    assert first.status_code == 200
    stale = client.post(
        f"/api/v1/proposals/{proposal['id']}/approve",
        headers=manager_headers,
        json={"base_version": 7},
    )
    assert stale.status_code == 409
    history = client.get(f"/api/v1/events/{event_id}/history", headers=manager_headers).json()
    assert len(history) == 1


def test_incident_reads_exclude_expired_and_outdated_recovery_plans(
    client, manager_headers, event_id, db_session
):
    incident, proposal = create_and_analyze_incident(client, manager_headers, event_id)
    incident_path = f"/api/v1/incidents/{incident['id']}"
    event_path = f"/api/v1/events/{event_id}"
    assert incident["recovery_plans_valid_until"]
    assert client.get(f"{incident_path}/proposals", headers=manager_headers).json()

    db_session.execute(update(Proposal).where(Proposal.incident_id == incident["id"]).values(
        created_at=datetime.now(UTC) - timedelta(days=8)
    ))
    db_session.commit()
    assert client.get(incident_path, headers=manager_headers).json()["recovery_plans_valid_until"] is None
    assert client.get(f"{incident_path}/proposals", headers=manager_headers).json() == []

    regenerated = client.post(f"{incident_path}/generate", headers=manager_headers)
    assert regenerated.status_code == 200, regenerated.text
    assert regenerated.json()["incident"]["recovery_plans_valid_until"]
    proposal = regenerated.json()["proposals"][0]
    edit = client.patch(event_path, headers={**manager_headers, "If-Match": str(proposal["base_version"])},
                        json={"name": "Updated conference"})
    assert edit.status_code == 200, edit.text

    reports = client.get(f"{event_path}/incidents", headers=manager_headers).json()
    assert reports[0]["recovery_plans_valid_until"] is None
    assert client.get(f"{incident_path}/proposals", headers=manager_headers).json() == []
    approved = client.post(f"/api/v1/proposals/{proposal['id']}/approve", headers=manager_headers,
                           json={"base_version": proposal["base_version"]})
    assert approved.status_code == 409


def test_viewer_cannot_approve(
    client: TestClient,
    manager_headers: dict[str, str],
    viewer_headers: dict[str, str],
    event_id: str,
) -> None:
    _, proposal = create_and_analyze_incident(client, manager_headers, event_id)
    denied = client.post(
        f"/api/v1/proposals/{proposal['id']}/approve",
        headers=viewer_headers,
        json={"base_version": proposal["base_version"]},
    )
    assert denied.status_code == 403
    snapshot = client.get(f"/api/v1/events/{event_id}/snapshot", headers=manager_headers).json()
    assert snapshot["event"]["version"] == 7


def test_failed_approval_rolls_back_plan_incident_and_audit(
    client, manager_headers, event_id, db_session, monkeypatch
):
    import pytest

    incident, proposal = create_and_analyze_incident(client, manager_headers, event_id)
    root = f"/api/v1/events/{event_id}"
    before = client.get(f"{root}/snapshot", headers=manager_headers).json()

    def fail_commit():
        raise RuntimeError("injected approval commit failure")

    with monkeypatch.context() as patch:
        patch.setattr(db_session, "commit", fail_commit)
        with pytest.raises(RuntimeError, match="injected approval commit failure"):
            client.post(
                f"/api/v1/proposals/{proposal['id']}/approve",
                headers=manager_headers,
                json={"base_version": proposal["base_version"]},
            )

    assert client.get(f"{root}/snapshot", headers=manager_headers).json() == before
    assert client.get(f"{root}/history", headers=manager_headers).json() == []
    assert (
        client.get(f"/api/v1/incidents/{incident['id']}", headers=manager_headers).json()["status"]
        == "OPTIONS_READY"
    )
