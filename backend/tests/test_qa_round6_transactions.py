from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Barrier

import pytest
from sqlalchemy import event as sqlalchemy_event
from sqlalchemy.orm import sessionmaker

from app import database
from app.ai.contracts import IncidentFacts, Unavailability
from app.main import app
from tests.conftest import create_and_analyze_incident
from tests.test_qa_round3 import at, equipment_event
from tests.test_qa_round5_screens import event_state, independent_sessions


@contextmanager
def fail_after_flush(session_factory):
    def fail(session):
        session.flush()
        raise RuntimeError("QA simulated database commit failure")

    sqlalchemy_event.listen(session_factory, "before_commit", fail)
    try:
        yield
    finally:
        sqlalchemy_event.remove(session_factory, "before_commit", fail)


@pytest.mark.parametrize(
    "operation", ["create", "metadata", "activity", "resource", "approve", "restore"]
)
def test_r6_011d_failed_commit_rolls_back_using_independent_sessions(
    client,
    manager_headers,
    event_id,
    db_session,
    monkeypatch,
    operation,
):
    factory = sessionmaker(bind=db_session.get_bind(), autoflush=False, expire_on_commit=False)
    monkeypatch.setattr(database, "SessionLocal", factory)
    monkeypatch.delitem(app.dependency_overrides, database.get_db)
    headers = manager_headers
    root = f"/api/v1/events/{event_id}"
    method = "PATCH"
    incident_path = None

    def read(route):
        result = client.get(route, headers=headers)
        assert result.status_code == 200
        return result.json()

    if operation == "restore":
        root, _, _, projector = equipment_event(client, headers)
        baseline = read(f"{root}/snapshot")
        incident = client.post(
            f"{root}/incidents",
            headers=headers,
            json={"raw_text": "Review the projector outage."},
        )
        assert incident.status_code == 201
        incident_id = incident.json()["id"]
        incident_path = f"/api/v1/incidents/{incident_id}"
        assert client.post(f"{incident_path}/interpret", headers=headers).status_code == 200
        facts = IncidentFacts(
            type="EQUIPMENT_UNAVAILABLE",
            unavailability=Unavailability(
                resource_id=projector,
                unavailable_quantity=1,
                starts_at=at("10:30"),
                ends_at=at("13:00"),
            ),
        )
        base_version = baseline["event"]["version"]
        confirmed = client.post(
            f"{incident_path}/confirm",
            headers=headers,
            json={
                "base_version": base_version,
                "facts": facts.model_dump(mode="json"),
            },
        )
        assert confirmed.status_code == 200
        generated = client.post(f"{incident_path}/generate", headers=headers)
        assert generated.status_code == 200
        proposal = generated.json()["proposals"][0]
        approved = client.post(
            f"/api/v1/proposals/{proposal['id']}/approve",
            headers=headers,
            json={"base_version": base_version},
        )
        assert approved.status_code == 200
        method, route, body = (
            "POST",
            f"{root}/resources/{projector}/outages/{incident_id}/restore",
            None,
        )
    elif operation == "approve":
        incident, proposal = create_and_analyze_incident(client, headers, event_id)
        incident_path = f"/api/v1/incidents/{incident['id']}"
        method, route = "POST", f"/api/v1/proposals/{proposal['id']}/approve"
        body = {"base_version": proposal["base_version"]}
    elif operation == "create":
        method, route, body = (
            "POST",
            "/api/v1/events",
            {
                "name": "QA rollback creation",
                "timezone": "UTC",
                "starts_at": "2027-01-08T09:00:00Z",
                "ends_at": "2027-01-08T17:00:00Z",
            },
        )
    elif operation == "metadata":
        route, body = root, {"description": "QA rollback metadata"}
    elif operation == "activity":
        row = read(f"{root}/snapshot")["activities"][0]
        route, body = f"{root}/activities/{row['id']}", {"title": "QA rollback activity"}
    else:
        row = next(item for item in read(f"{root}/snapshot")["resources"] if item["kind"] == "ROOM")
        route = f"{root}/resources/{row['id']}"
        body = {
            key: row[key] for key in ("code", "kind", "capacity", "capabilities", "availability")
        }
        body["name"] = "QA rollback resource"

    def persisted_state():
        return {
            "snapshot": read(f"{root}/snapshot"),
            "history": read(f"{root}/history"),
            "portfolio": read("/api/v1/events"),
            "incident": read(incident_path) if incident_path else None,
        }

    before = persisted_state()
    base_version = before["snapshot"]["event"]["version"]
    write_headers = {**headers, "If-Match": str(base_version)}
    with (
        fail_after_flush(factory),
        pytest.raises(RuntimeError, match="QA simulated database commit failure"),
    ):
        client.request(method, route, headers=write_headers, json=body)
    assert persisted_state() == before

    retry = client.request(method, route, headers=write_headers, json=body)
    assert retry.status_code == (201 if operation == "create" else 200), retry.text
    after = persisted_state()
    if operation == "create":
        assert len(after["portfolio"]) == len(before["portfolio"]) + 1
        new_id = retry.json()["id"]
        assert len(read(f"/api/v1/events/{new_id}/history")) == 1
        assert after["snapshot"] == before["snapshot"]
    else:
        assert after["snapshot"]["event"]["version"] == base_version + 1
        assert len(after["history"]) == len(before["history"]) + 1


def test_r6_011b_outage_restore_and_recovery_approval_share_the_event_version(
    client,
    manager_headers,
    db_session,
):
    headers = manager_headers
    root, _, _, projector = equipment_event(client, headers)

    def recovery(start, end):
        version = event_state(client, root, headers)[0]["event"]["version"]
        created = client.post(
            f"{root}/incidents", headers=headers, json={"raw_text": "Review a projector outage."}
        )
        assert created.status_code == 201
        incident_id = created.json()["id"]
        path = f"/api/v1/incidents/{incident_id}"
        assert client.post(f"{path}/interpret", headers=headers).status_code == 200
        facts = IncidentFacts(
            type="EQUIPMENT_UNAVAILABLE",
            unavailability=Unavailability(
                resource_id=projector,
                unavailable_quantity=1,
                starts_at=at(start),
                ends_at=at(end),
            ),
        )
        reviewed = client.post(
            f"{path}/confirm",
            headers=headers,
            json={"base_version": version, "facts": facts.model_dump(mode="json")},
        )
        assert reviewed.status_code == 200, reviewed.text
        generated = client.post(f"{path}/generate", headers=headers)
        assert generated.status_code == 200, generated.text
        options = generated.json()["proposals"]
        assert options and all(option["validation"]["feasible"] for option in options)
        return incident_id, options[0]

    def approve(session, proposal):
        return session.post(
            f"/api/v1/proposals/{proposal['id']}/approve",
            headers=headers,
            json={"base_version": proposal["base_version"]},
        )

    first, approved = recovery("10:30", "13:00")
    assert approve(client, approved).status_code == 200
    second, pending = recovery("14:00", "15:00")
    before, previous_history = event_state(client, root, headers)
    version = before["event"]["version"]
    assert pending["base_version"] == version
    barrier = Barrier(2, timeout=15)
    with independent_sessions(db_session) as independent, ThreadPoolExecutor(2) as workers:

        def restore():
            barrier.wait()
            return independent.post(
                f"{root}/resources/{projector}/outages/{first}/restore",
                headers={**headers, "If-Match": str(version)},
            )

        def accept():
            barrier.wait()
            return approve(independent, pending)

        restoring, accepting = workers.submit(restore), workers.submit(accept)
        restored, accepted = restoring.result(), accepting.result()
        after, history = event_state(independent, root, headers)
        current_incident = independent.get(f"/api/v1/incidents/{second}", headers=headers).json()

    assert sorted((restored.status_code, accepted.status_code)) == [200, 409]
    assert after["event"]["version"] == version + 1
    assert after["validation"]["feasible"]
    assert history[1:] == previous_history
    outages = {
        item["incident_id"]: item
        for row in after["resources"]
        if row["id"] == projector
        for item in row["outages"]
    }
    if restored.status_code == 200:
        assert outages[first]["restored_at"] and second not in outages
        assert current_incident["status"] != "RESOLVED"
        assert history[0]["action"] == "RESOURCE_RESTORED"
    else:
        assert not outages[first]["restored_at"] and second in outages
        assert current_incident["status"] == "RESOLVED"
        assert history[0]["proposal_id"] == pending["id"]


def test_r6_011b_reconfirming_facts_requires_a_new_recovery_proposal(
    client,
    manager_headers,
    event_id,
    db_session,
):
    headers = manager_headers
    incident, first = create_and_analyze_incident(client, headers, event_id)
    incident_path = f"/api/v1/incidents/{incident['id']}"
    root = f"/api/v1/events/{event_id}"
    version = first["base_version"]
    with independent_sessions(db_session) as independent:
        before = event_state(independent, root, headers)
        facts = {**incident["confirmed_facts"], "delay_minutes": 35}
        reviewed = independent.post(
            f"{incident_path}/confirm",
            headers=headers,
            json={"base_version": version, "facts": facts},
        )
        assert reviewed.status_code == 200, reviewed.text
        assert reviewed.json()["confirmed_facts"]["delay_minutes"] == 35
        obsolete = independent.post(
            f"/api/v1/proposals/{first['id']}/approve",
            headers=headers,
            json={"base_version": version},
        )
        assert obsolete.status_code in (409, 422), obsolete.text
        assert event_state(independent, root, headers) == before
        generated = independent.post(f"{incident_path}/generate", headers=headers)
        assert generated.status_code == 200, generated.text
        replacement = generated.json()["proposals"][0]
        assert replacement["id"] != first["id"] and replacement["validation"]["feasible"]
        accepted = independent.post(
            f"/api/v1/proposals/{replacement['id']}/approve",
            headers=headers,
            json={"base_version": version},
        )
        assert accepted.status_code == 200, accepted.text
        snapshot, history = event_state(independent, root, headers)
        assert snapshot["event"]["version"] == version + 1
        assert snapshot["validation"]["feasible"]
        assert history[0]["proposal_id"] == replacement["id"] and history[1:] == before[1]
