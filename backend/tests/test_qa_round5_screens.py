from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event as sqlalchemy_event, func, select
from sqlalchemy.orm import Session

from app.ai.contracts import IncidentExtraction, PlanningIntent, ScenarioExtraction
from app.ai.incident_facts import ground_incident, ground_scenario
from app.ai.orchestrator import event_context, facts_problems
from app.ai.planning_input import ground_planning_intent
from app.api import system
from app.config import get_settings
from app.database import get_db
from app.main import app
from app.models import Activity, AuditEvent, Event, Incident, IncidentStatus, Proposal, ProposalStatus, Resource, User, UserRole
from app.security import create_access_token, hash_password, verify_password


OPEN = "2027-05-20T09:00:00+03:00"
CLOSE = "2027-05-20T17:00:00+03:00"


def register(client, *, email=None, password="Round5Fixture123!"):
    return client.post("/api/v1/auth/register", json={
        "email": email or f"qa5-{uuid4().hex}@example.com",
        "full_name": "Round 5 QA Manager",
        "password": password,
        "password_confirmation": password,
    })


@pytest.fixture
def qa_manager(client):
    response = register(client)
    assert response.status_code == 201, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def create_event(client, headers, **fields):
    response = client.post("/api/v1/events", headers=headers, json={
        "name": "QA5 Operations Workshop", "starts_at": OPEN, "ends_at": CLOSE,
        "timezone": "Asia/Jerusalem", "venue": {"name": "Tel Aviv"}, **fields,
    })
    assert response.status_code == 201, response.text
    return f"/api/v1/events/{response.json()['id']}"


def event_state(client, root, headers):
    responses = [client.get(f"{root}/{suffix}", headers=headers) for suffix in ("snapshot", "history")]
    assert all(response.is_success for response in responses)
    return tuple(response.json() for response in responses)


@pytest.mark.parametrize("payload", [
    {"name": "   "},
    {"venue": {"name": "   "}},
    {"status": "LIVE"},
    {"expected_attendance": -1},
    {"timezone": "no/such/zone"},
    {"ends_at": OPEN},
])
def test_r5_009b_invalid_metadata_preserves_entire_record(client, qa_manager, payload):
    root = create_event(client, qa_manager)
    before = event_state(client, root, qa_manager)
    rejected = client.patch(root, headers={**qa_manager, "If-Match": "1"}, json=payload)
    assert rejected.status_code == 422, rejected.text
    assert event_state(client, root, qa_manager) == before


def test_r5_009a_013a_metadata_version_audit_and_noop(client, qa_manager):
    root = create_event(client, qa_manager)
    before, initial_audit = event_state(client, root, qa_manager)
    payload = {"name": "QA5 Operations Workshop Revised", "description": "Updated QA description",
               "venue": {"name": "Herzliya"}}
    missing = client.patch(root, headers=qa_manager, json=payload)
    assert missing.status_code == 428
    edited = client.patch(root, headers={**qa_manager, "If-Match": "1", "X-Request-ID": "qa5-metadata-write"}, json=payload)
    assert edited.status_code == 200, edited.text
    assert edited.json()["version"] == 2
    after, audit = event_state(client, root, qa_manager)
    assert after["event"]["id"] == before["event"]["id"]
    assert audit[1:] == initial_audit and len(audit) == 2
    assert (audit[0]["action"], audit[0]["old_version"], audit[0]["new_version"]) == ("EVENT_UPDATED", 1, 2)
    assert audit[0]["request_id"] and audit[0]["actor_name"] == "Round 5 QA Manager"
    assert audit[0]["diff"][0]["fields"]["name"] == {"before": before["event"]["name"], "after": payload["name"]}
    stale = client.patch(root, headers={**qa_manager, "If-Match": "1"}, json={"name": "Stale edited name"})
    assert stale.status_code == 409
    same = client.patch(root, headers={**qa_manager, "If-Match": "2"}, json=payload)
    assert same.status_code == 200 and same.json()["version"] == 2
    assert event_state(client, root, qa_manager) == (after, audit)


@pytest.mark.parametrize(("length", "status"), [(11, 422), (12, 201), (200, 201), (201, 422)])
def test_r5_002b_registration_length_and_empty_owned_portfolio(client, length, status):
    password = "p" * length
    response = register(client, password=password)
    assert response.status_code == status, response.text
    if status == 201:
        result = response.json()
        assert "password" not in response.text and password not in response.text
        assert client.get("/api/v1/events", headers={"Authorization": "Bearer " + result["access_token"]}).json() == []


@contextmanager
def independent_sessions(db_session, *, fail_request=None):
    original = app.dependency_overrides[get_db]

    def isolated():
        with Session(db_session.get_bind(), autoflush=False, expire_on_commit=False) as session:
            if fail_request:
                sqlalchemy_event.listen(session, "before_commit", fail_request)
            yield session

    app.dependency_overrides[get_db] = isolated
    try:
        with TestClient(app, raise_server_exceptions=False) as independent:
            yield independent
    finally:
        app.dependency_overrides[get_db] = original


def test_r5_002b_002c_concurrent_registration_and_auth(client, db_session):
    address = f"qa5-{uuid4().hex}@example.com"
    password = "Round5Fixture123!"
    with independent_sessions(db_session) as independent, ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(lambda email: register(independent, email=email), [address, f" {address.upper()} "]))
    assert sorted(result.status_code for result in results) == [201, 409]
    account = db_session.scalars(select(User).where(User.email == address)).one()
    assert account.password_hash != password and verify_password(password, account.password_hash)
    login = "/api/v1/auth/login"
    assert client.post(login, json={"email": f" {address.upper()} ", "password": password}).status_code == 200
    wrong = client.post(login, json={"email": address, "password": "Wrong password"})
    unknown = client.post(login, json={"email": "missing@example.com", "password": password})
    assert wrong.status_code == unknown.status_code == 401
    failure = {"code": "UNAUTHENTICATED", "message": "Invalid email or password"}
    for response in (wrong, unknown):
        assert {key: value for key, value in response.json()["detail"].items() if key != "request_id"} == failure


def scheduled_event(client, headers):
    root = create_event(client, headers, resources=[{"name": "Room A", "code": "ROOM-A", "kind": "ROOM", "capacity": 100}],
                        activities=[{"title": "Opening", "code": "OPENING", "duration_minutes": 60, "expected_attendance": 80}])
    snapshot, _ = event_state(client, root, headers)
    activity, room = snapshot["activities"][0], snapshot["resources"][0]
    response = client.patch(f"{root}/activities/{activity['id']}", headers={**headers, "If-Match": "1"}, json={
        "starts_at": "2027-05-20T10:00:00+03:00", "ends_at": "2027-05-20T11:00:00+03:00", "room_id": room["id"],
    })
    assert response.status_code == 200, response.text
    return root, activity["id"], room["id"]


def action(client, root, headers, version, verb):
    return client.post(f"{root}/{verb}", headers={**headers, "If-Match": str(version)})


def test_r5_005_008_009d_lifecycle_validation_and_read_only(client, qa_manager):
    root, activity, room = scheduled_event(client, qa_manager)
    before = event_state(client, root, qa_manager)
    assert before[0]["event"]["status"] == "DRAFT"
    assert action(client, root, qa_manager, 2, "activate").status_code == 409
    assert action(client, root, qa_manager, 2, "complete").status_code == 409
    assert event_state(client, root, qa_manager) == before
    report = client.post(f"{root}/activities/validate", headers=qa_manager)
    assert report.status_code == 200 and report.json()["feasible"]
    ready, history = event_state(client, root, qa_manager)
    assert ready["event"]["status"] == "READY" and ready["event"]["version"] == 2
    assert history == before[1]
    assert action(client, root, qa_manager, 1, "activate").status_code == 409
    assert action(client, root, qa_manager, 2, "activate").json()["status"] == "LIVE"
    live = event_state(client, root, qa_manager)
    assert live[0]["event"]["version"] == 3 and live[1][1:] == history
    assert live[1][0]["origin"] == "activation"
    assert action(client, root, qa_manager, 3, "activate").status_code == 409
    assert action(client, root, qa_manager, 3, "archive").status_code == 409
    assert client.patch(root, headers={**qa_manager, "If-Match": "3"},
                        json={"starts_at": "2027-05-20T10:30:00+03:00"}).status_code == 422
    room_patch = {"code": "ROOM-A", "name": "Room A", "kind": "ROOM", "capacity": 79}
    reduced = client.patch(f"{root}/resources/{room}", headers={**qa_manager, "If-Match": "3"}, json=room_patch)
    assert reduced.status_code == 422 and reduced.json()["detail"]["code"] == "SCHEDULE_CONFLICT"
    assert client.delete(f"{root}/resources/{room}", headers={**qa_manager, "If-Match": "3"}).status_code in (409, 422)
    assert event_state(client, root, qa_manager) == live
    assert action(client, root, qa_manager, 3, "complete").json()["status"] == "COMPLETED"
    assert action(client, root, qa_manager, 4, "complete").status_code == 409
    assert action(client, root, qa_manager, 4, "activate").status_code == 409
    for version, status in [(4, "COMPLETED"), (5, "ARCHIVED")]:
        locked = event_state(client, root, qa_manager)
        assert locked[0]["event"]["status"] == status
        assert len(locked[1]) == version
        for method, path, data in [
            ("PATCH", root, {"name": "Unauthorized edit"}),
            ("PATCH", f"{root}/planning-rules", {"dependencies": []}),
            ("POST", f"{root}/activities", {"code": "NEW", "title": "Unauthorized activity", "duration_minutes": 60}),
            ("PATCH", f"{root}/activities/{activity}", {"title": "Unauthorized edit"}),
            ("DELETE", f"{root}/activities/{activity}", None),
            ("POST", f"{root}/resources", {"code": "NEW", "name": "Unauthorized room", "kind": "ROOM", "capacity": 100}),
            ("PATCH", f"{root}/resources/{room}", {"code": "ROOM-A", "name": "Unauthorized room", "kind": "ROOM", "capacity": 100}),
            ("DELETE", f"{root}/resources/{room}", None),
            ("POST", f"{root}/incidents", {"raw_text": "Do not accept this report"}),
            ("POST", f"{root}/schedule/plan", {"text": "Plan the event using the existing activities."}),
        ]:
            options = {} if data is None else {"json": data}
            result = client.request(method, path, headers={**qa_manager, "If-Match": str(version)}, **options)
            assert result.status_code == 409, result.text
        assert event_state(client, root, qa_manager) == locked
        if version == 4:
            assert action(client, root, qa_manager, 4, "archive").json()["status"] == "ARCHIVED"
    assert action(client, root, qa_manager, 5, "archive").status_code == 409
    assert action(client, root, qa_manager, 5, "activate").status_code == 409


@pytest.mark.parametrize("archived", [False, True], ids=["completed", "archived"])
def test_r5_008_010d_terminal_plan_and_outage_writes_are_rejected(
    client, db_session, qa_manager, archived, monkeypatch,
):
    root, activity_id, _ = scheduled_event(client, qa_manager)
    event_id = root.rsplit("/", 1)[-1]
    assert client.post(f"{root}/activities/validate", headers=qa_manager).json()["feasible"]
    assert action(client, root, qa_manager, 2, "activate").is_success
    event = db_session.get(Event, event_id)
    unused_room = Resource(event_id=event_id, code="UNUSED", name="Spare room", kind="ROOM", capacity=80)
    db_session.add(unused_room)
    db_session.flush()
    outage = Incident(
        event_id=event_id, reported_by_id=event.created_by_id, status=IncidentStatus.RESOLVED,
        raw_text="Spare room unavailable", confirmed_facts={"type": "ROOM_UNAVAILABLE", "unavailability": {
            "resource_id": unused_room.id, "starts_at": OPEN, "ends_at": CLOSE,
        }},
    )
    open_report = Incident(event_id=event_id, reported_by_id=event.created_by_id,
                           status=IncidentStatus.OPTIONS_READY, raw_text="Review this operational issue")
    db_session.add_all([outage, open_report])
    db_session.commit()
    assert action(client, root, qa_manager, 3, "complete").is_success
    if archived:
        assert action(client, root, qa_manager, 4, "archive").is_success
    version = 5 if archived else 4
    proposals = [Proposal(
        event_id=event_id, base_version=version, kind=kind, incident_id=incident_id,
        title="Valid-looking plan at terminal version", status=ProposalStatus.VALIDATED,
        validation={"feasible": True}, changes=[{"activity_id": activity_id}],
    ) for kind, incident_id in [("schedule", None), ("recovery", open_report.id)]]
    db_session.add_all(proposals)
    db_session.commit()
    baseline = event_state(client, root, qa_manager)
    assert baseline[0]["event"]["version"] == version
    for prefix, proposal in zip(("schedule-proposals", "proposals"), proposals, strict=True):
        denied = client.post(f"/api/v1/{prefix}/{proposal.id}/approve", headers=qa_manager,
                             json={"base_version": version})
        assert denied.status_code == 409 and "read-only" in denied.json()["detail"]["message"]
        assert client.post(f"/api/v1/proposals/{proposal.id}/reject", headers=qa_manager).status_code == 409
        assert proposal.status == ProposalStatus.VALIDATED and proposal.approved_at is None
    restored = action(client, root, qa_manager, version, f"resources/{unused_room.id}/outages/{outage.id}/restore")
    assert restored.status_code == 409 and "read-only" in restored.text
    cancelled = client.post(f"/api/v1/incidents/{open_report.id}/cancel", headers=qa_manager)
    assert cancelled.status_code == 409 and "read-only" in cancelled.text
    incident_path = f"/api/v1/incidents/{open_report.id}"
    write_headers = {**qa_manager, "If-Match": str(version)}
    room_body = {"name": "Spare room", "code": "UNUSED", "kind": "ROOM", "capacity": 80}
    legal_room = {**room_body, "name": "Additional room", "code": "ADDED"}

    def should_not_dispatch(*_args, **_kwargs):
        pytest.fail("A rejected terminal operation reached the provider")

    with monkeypatch.context() as guard:
        guard.setattr("app.api.planning.orchestrator", should_not_dispatch)
        guard.setattr("app.api.incidents.orchestrator", should_not_dispatch)
        guard.setattr("app.api.proposals.orchestrator", should_not_dispatch)
        for method, path, payload in (
            ("PATCH", root, {"name": "Read-only event"}),
            ("PATCH", f"{root}/planning-rules", {"preferences": ["Room A"]}),
            ("POST", f"{root}/activities", {"title": "New talk", "code": "TALK", "duration_minutes": 30}),
            ("PATCH", f"{root}/activities/{activity_id}", {"title": "Edited talk"}),
            ("DELETE", f"{root}/activities/{activity_id}", None),
            ("POST", f"{root}/resources", legal_room),
            ("PATCH", f"{root}/resources/{unused_room.id}", room_body),
            ("DELETE", f"{root}/resources/{unused_room.id}", None),
            ("POST", f"{root}/incidents", {"raw_text": "The planned session starts later."}),
            ("POST", f"{root}/schedule/plan", {"text": "Plan the existing event."}),
            ("POST", f"{incident_path}/analyze", None),
            ("POST", f"{incident_path}/interpret", None),
            ("POST", f"{incident_path}/clarify", {"text": "The disruption needs review."}),
            ("POST", f"{incident_path}/generate", None),
            ("POST", f"{incident_path}/confirm", {"base_version": version,
                                                "facts": {"type": "SPEAKER_DELAY", "delay_minutes": 10}}),
            ("POST", f"/api/v1/proposals/{proposals[0].id}/explain", None),
        ):
            response = client.request(method, path, headers=write_headers, json=payload)
            assert response.status_code == 409 and "read-only" in response.text, (path, response.text)
    before_check = event.validated_version
    assert client.post(f"{root}/activities/validate", headers=qa_manager).json()["feasible"]
    db_session.refresh(event)
    assert event.validated_version == before_check
    scenario = client.post(f"{root}/simulate", headers=qa_manager, json={
        "base_version": version,
        "hypothesis": {"unavailability": [{
            "resource_id": unused_room.id, "starts_at": OPEN, "ends_at": CLOSE,
        }]},
    })
    assert scenario.status_code == 200 and scenario.json()["search_status"] == "NO_IMPACT"
    for method in ("PATCH", "DELETE"):
        audit_id = baseline[1][0]["id"]
        assert client.request(method, f"{root}/history/{audit_id}", headers=qa_manager).status_code in (404, 405)
    assert event_state(client, root, qa_manager) == baseline
    assert outage.resource_restored_at is None
    assert open_report.status == IncidentStatus.OPTIONS_READY


def test_r5_009c_timezone_write_preserves_event_and_schedule_instants(client, qa_manager):
    root, _, _ = scheduled_event(client, qa_manager)
    before, audit = event_state(client, root, qa_manager)
    updated = client.patch(root, headers={**qa_manager, "If-Match": "2"}, json={"timezone": "UTC"})
    assert updated.status_code == 200, updated.text
    after, ledger = event_state(client, root, qa_manager)
    assert after["event"]["timezone"] == "UTC"
    assert [after["event"][key] for key in ("starts_at", "ends_at")] == [
        before["event"][key] for key in ("starts_at", "ends_at")
    ]
    assert {key: after[key] for key in ("activities", "resources", "planning_rules")} == {
        key: before[key] for key in ("activities", "resources", "planning_rules")
    }
    assert ledger[0]["diff"] == [{"fields": {"timezone": {"before": "Asia/Jerusalem", "after": "UTC"}}}]
    assert ledger[1:] == audit


def test_r5_012a_owner_and_viewer_scope(client, qa_manager, db_session, viewer_headers):
    root, activity, room = scheduled_event(client, qa_manager)
    other = register(client).json()
    foreign = {"Authorization": "Bearer " + other["access_token"]}
    foreign_root, _, foreign_room = scheduled_event(client, foreign)
    viewer_id = client.get("/api/v1/auth/me", headers=viewer_headers).json()["id"]
    assert db_session.get(User, viewer_id).role == UserRole.VIEWER
    viewer_owned = create_event(client, qa_manager, name="Viewer-owned fixture")
    db_session.get(Event, viewer_owned.rsplit("/", 1)[-1]).created_by_id = viewer_id
    db_session.commit()
    assert client.get(f"{viewer_owned}/snapshot", headers=viewer_headers).status_code == 200
    assert client.get(f"{viewer_owned}/history", headers=viewer_headers).status_code == 200
    assert {row["name"] for row in client.get("/api/v1/events", headers=viewer_headers).json()} == {"Viewer-owned fixture"}
    assert {row["id"] for row in client.get("/api/v1/events", headers=foreign).json()} == {foreign_root.rsplit("/", 1)[-1]}
    before = event_state(client, root, qa_manager)
    payload = {"text": "Use only the existing named resources for this event."}
    expired_settings = get_settings().model_copy(update={"access_token_minutes": -1})
    expired_token = create_access_token(subject=other["user"]["id"], role="MANAGER", settings=expired_settings)
    expired = {"Authorization": f"Bearer {expired_token}"}
    room_input = {"code": "ROOM-A", "name": "Room A", "kind": "ROOM", "capacity": 80}
    activity_input = {"code": "NEW", "title": "New activity", "duration_minutes": 60}
    for method, suffix, body in [
        ("GET", "/snapshot", None), ("GET", "/history", None), ("GET", "/incidents", None),
        ("GET", "/resources", None), ("PATCH", "", {"name": "Other owner"}),
        ("POST", "/activate", None), ("POST", "/complete", None), ("POST", "/archive", None),
        ("POST", "/activities/validate", None), ("POST", "/activities", activity_input),
        ("POST", "/schedule/plan", payload), ("POST", "/simulate/interpret", payload),
        ("PATCH", f"/activities/{activity}", {"room_id": room}),
        ("DELETE", f"/activities/{activity}", None), ("POST", "/resources", room_input),
        ("PATCH", f"/resources/{room}", room_input), ("DELETE", f"/resources/{room}", None),
        ("POST", "/incidents", {"raw_text": "An incident report"}),
        ("GET", "/schedule/proposals", None),
    ]:
        options = {} if body is None else {"json": body}
        for headers, expected in [({}, 401), ({"Authorization": "Bearer malformed"}, 401), (expired, 401), (foreign, 404)]:
            response = client.request(method, root + suffix, headers={**headers, "If-Match": "2"}, **options)
            assert response.status_code == expected, (method, suffix, response.text)
    for method, suffix, body in [
        ("PATCH", "", {"name": "Attempted write"}), ("POST", "/archive", None),
        ("POST", "/activities/validate", None), ("POST", "/schedule/plan", payload),
        ("POST", "/simulate/interpret", payload), ("POST", "/incidents", {"raw_text": "An incident report"}),
    ]:
        options = {} if body is None else {"json": body}
        response = client.request(method, viewer_owned + suffix, headers={**viewer_headers, "If-Match": "1"}, **options)
        assert response.status_code == 403, (suffix, response.text)
    mixed = client.patch(f"{root}/activities/{activity}", headers={**qa_manager, "If-Match": "2"}, json={"room_id": foreign_room})
    assert mixed.status_code == 422
    assert client.get("/api/v1/auth/me", headers=expired).status_code == 401
    assert event_state(client, root, qa_manager) == before


@pytest.mark.parametrize("credential", ["", "round5-dummy-server-only-credential"], ids=["missing", "configured"])
def test_r5_012d_capabilities_keep_provider_credentials_on_the_server(client, monkeypatch, credential):
    settings = get_settings().model_copy(update={"ai_provider": "gemini", "gemini_api_key": credential})
    monkeypatch.setattr(system, "get_settings", lambda: settings)
    response = client.get("/api/v1/system/capabilities")
    assert response.status_code == 200
    data = response.json()
    assert set(data) == {"ai_provider", "ai_model", "simulated", "ai_configured", "max_proposals", "hard_constraints"}
    assert data["ai_provider"] == "gemini" and data["simulated"] is False
    assert data["ai_configured"] is bool(credential)
    if credential:
        assert credential not in response.text


def test_r5_009e_013a_two_concurrent_metadata_writes(client, qa_manager, db_session):
    root = create_event(client, qa_manager)
    barrier = Barrier(2, timeout=15)
    current = {**qa_manager, "If-Match": "1"}
    with independent_sessions(db_session) as independent, ThreadPoolExecutor(max_workers=2) as workers:
        missing = independent.patch(root, headers=qa_manager, json={"description": "Missing version"})
        assert missing.status_code == 428 and missing.json()["detail"]["code"] == "VERSION_REQUIRED"

        def write(index):
            barrier.wait()
            return independent.patch(root, headers=current, json={"description": f"Concurrent value {index}"})

        results = list(workers.map(write, [1, 2]))
        assert sorted(response.status_code for response in results) == [200, 409]
        snapshot, ledger = event_state(independent, root, qa_manager)
        stale = independent.patch(root, headers=current, json={"description": "Unrefreshed edit"})
        assert stale.status_code == 409 and stale.json()["detail"]["current_version"] == 2
        assert event_state(independent, root, qa_manager) == (snapshot, ledger)
    winner = next(response.json() for response in results if response.status_code == 200)
    assert snapshot["event"]["version"] == 2 and snapshot["event"]["description"] == winner["description"]
    assert len(ledger) == 2 and ledger[0]["new_version"] == 2


@pytest.mark.parametrize("operation", ["create", "metadata", "archive"])
def test_r5_004c_013b_transaction_failure_rolls_back(client, qa_manager, db_session, operation):
    root = create_event(client, qa_manager)
    sql_counts = (Event, Activity, Resource, AuditEvent)

    def counts():
        return [db_session.scalar(select(func.count()).select_from(model)) for model in sql_counts]

    before = event_state(client, root, qa_manager)
    before_counts = counts()

    def fail_after_flush(session):
        session.flush()
        raise RuntimeError("QA-only isolated commit failure")

    def write(test_client):
        if operation == "create":
            return test_client.post("/api/v1/events", headers=qa_manager, json={
                "name": "Retriable transaction", "starts_at": OPEN, "ends_at": CLOSE, "timezone": "Asia/Jerusalem",
                "resources": [{"name": "Room C", "code": "ROOM-C", "kind": "ROOM", "capacity": 80}],
                "activities": [{"title": "Retriable talk", "code": "TALK", "duration_minutes": 30}],
            })
        if operation == "metadata":
            return test_client.patch(root, headers={**qa_manager, "If-Match": "1"}, json={"name": "Retriable update"})
        return action(test_client, root, qa_manager, 1, "archive")

    with independent_sessions(db_session, fail_request=fail_after_flush) as failing:
        assert write(failing).status_code == 500
    assert counts() == before_counts
    assert event_state(client, root, qa_manager) == before
    with independent_sessions(db_session) as independent:
        response = write(independent)
        assert response.status_code == (201 if operation == "create" else 200), response.text
        new_root = f"/api/v1/events/{response.json()['id']}"
        snapshot, ledger = event_state(independent, new_root, qa_manager)
    assert snapshot["event"]["version"] == len(ledger) == (1 if operation == "create" else 2)


@pytest.mark.parametrize(("phrase", "asks_for_clarification"), [
    ("Both activities may be rescheduled; preserve their durations and equipment requirements.", False),
    ("אפשר לשנות את שעות וחדרי הפעילויות תוך שמירה על המשכים ודרישות הציוד.", False),
    ("Activities can be moved; preserve all dependencies.", False),
    ("Both activities may be rescheduled; add a third projector.", True),
    ("Both activities may be moved to 08:00.", True),
])
def test_r5_016_scope_checks_distinguish_baseline_policies_from_unsupported_edits(
    client, qa_manager, db_session, phrase, asks_for_clarification,
):
    root, _, room = scheduled_event(client, qa_manager)
    event = db_session.get(Event, root.rsplit("/", 1)[-1])
    extraction = ScenarioExtraction.model_validate({
        "unavailability": [{"resource_id": room, "starts_at": "2027-05-20T10:00", "ends_at": "2027-05-20T11:00"}],
        "unsupported_requirements": [phrase],
    })
    result = ground_scenario(event, extraction, event_context(event), phrase)
    assert bool(result.clarification_questions) is asks_for_clarification
    assert [window.resource_id for window in result.unavailability] == [room]


def test_r5_016_grounding_honors_bilingual_local_hard_placements(client, qa_manager, db_session):
    root = create_event(client, qa_manager, ends_at="2027-05-21T17:00:00+03:00", resources=[
        {"code": "EAST", "name": "East Hall", "kind": "ROOM", "capacity": 100},
        {"code": "WEST", "name": "West Hall", "kind": "ROOM", "capacity": 100},
    ], activities=[
        {"code": "PANEL", "title": "Design Panel", "duration_minutes": 60},
        {"code": "FORUM", "title": "Research Forum", "duration_minutes": 60},
    ])
    event = db_session.get(Event, root.rsplit("/", 1)[-1])
    panel = next(item for item in event.activities if item.code == "PANEL")
    forum = next(item for item in event.activities if item.code == "FORUM")
    east = next(item for item in event.resources if item.code == "EAST")
    west = next(item for item in event.resources if item.code == "WEST")
    model = PlanningIntent.model_validate({"constraints": [{"activity_id": panel.id, "room_id": west.id}]})
    for brief in [
        "Schedule Design Panel on 21 May 2027 from 10:00 to 11:00 in East Hall and Research Forum from 11:00 to 12:00 in West Hall.",
        "שבץ את Design Panel ב־21 במאי 2027 בשעות 10:00–11:00 בחדר East Hall ואת Research Forum בשעות 11:00–12:00 בחדר West Hall.",
    ]:
        output = ground_planning_intent(event, model, brief)
        assert not output.clarification_questions
        assert {(rule.activity_id, rule.room_id) for rule in output.constraints if rule.room_id} == {(panel.id, east.id), (forum.id, west.id)}
        assert {(rule.activity_id, rule.fixed_start.isoformat()) for rule in output.constraints if rule.fixed_start} == {
            (panel.id, "2027-05-21T07:00:00+00:00"), (forum.id, "2027-05-21T08:00:00+00:00"),
        }
    intent = ground_planning_intent(event, PlanningIntent(), "If possible, schedule Design Panel from 10:00 to 11:00 in East Hall.")
    assert intent.constraints == []
    panel.resource_requirements = [
        {"kind": "STAFF", "role": "AV technician", "units": 1},
        {"kind": "EQUIPMENT", "capability": "Portable Projector", "units": 1},
    ]
    model = PlanningIntent(unsupported_requirements=[
        "Preserve the AV and projector requirements", "Preserve the camera requirements",
        "Replace the projector with a camera",
    ])
    common = ground_planning_intent(
        event, model,
        "Schedule Design Panel in East Hall and Research Forum in West Hall "
        "from 10:00 to 11:00 on May 21, 2027.",
    )
    assert common.unsupported_requirements == [
        "Preserve the camera requirements", "Replace the projector with a camera",
    ]
    fixed = [rule for rule in common.constraints if rule.fixed_start]
    assert {rule.activity_id for rule in fixed} == {panel.id, forum.id}
    assert {rule.fixed_start.isoformat() for rule in fixed} == {"2027-05-21T07:00:00+00:00"}
    separate = ground_planning_intent(
        event, PlanningIntent(),
        "Schedule Design Panel in East Hall and schedule Research Forum in West Hall "
        "from 10:00 to 11:00 on May 21, 2027.",
    )
    assert {rule.activity_id for rule in separate.constraints if rule.fixed_start} == {forum.id}
    incident = IncidentExtraction.model_validate({"type": "SPEAKER_DELAY", "activity_id": panel.id, "delay_minutes": 30,
        "planning_rules": {"constraints": [{"activity_id": panel.id, "earliest_start": "2027-05-21T11:30:00Z"}]}})
    grounded = ground_incident(event, incident, event_context(event),
                               report="המרצה של Design Panel יאחר ב־30 דקות. הפעילות תתחיל לא לפני 11:30 ב־21 במאי 2027.")
    assert not grounded.clarification_questions
    assert [rule.earliest_start.isoformat() for rule in grounded.planning_rules.constraints if rule.earliest_start] == [
        "2027-05-21T08:30:00+00:00",
    ]
    ambiguous = ground_incident(event, incident, event_context(event),
                                report="Design Panel must not begin before 11:30.")
    assert "Specify the date and UTC offset of the time limit." in facts_problems(event, ambiguous)


def test_r5_002b_eight_character_legacy_password_can_sign_in_but_cannot_register(client, db_session):
    password = "p" * 8
    account = User(email="qa5-legacy@example.com", full_name="Legacy Account QA",
                   password_hash=hash_password(password), role=UserRole.MANAGER)
    db_session.add(account)
    db_session.commit()
    assert register(client, password=password).status_code == 422
    assert client.post("/api/v1/auth/login", json={"email": account.email, "password": password}).status_code == 200
    assert client.post("/api/v1/auth/login", json={"email": account.email, "password": "p" * 7}).status_code == 422


@pytest.mark.parametrize("invalid", [
    {"name": "   "},
    {"starts_at": None},
    {"starts_at": "2027-05-20T09:00:00"},
    {"starts_at": "2027-02-30T09:00:00+02:00"},
    {"ends_at": OPEN},
    {"timezone": "Invalid/Zone"},
    {"resources": [{"name": "Room", "code": "ROOM", "kind": "ROOM", "capacity": -1}]},
    {"resources": [{"name": "Projector", "code": "PROJ", "kind": "EQUIPMENT", "quantity": 0}]},
    {"activities": [{"title": "Invalid activity", "code": "BAD", "duration_minutes": 0}]},
    {"activities": [{"title": "First added activity", "code": "FIRST", "duration_minutes": 60},
                    {"title": "Second added activity", "code": "SECOND", "duration_minutes": 60}],
     "planning_rules": {"dependencies": [{"predecessor_id": "FIRST", "successor_id": "SECOND", "minimum_gap_minutes": 0},
                                         {"predecessor_id": "SECOND", "successor_id": "FIRST", "minimum_gap_minutes": 0}]}},
])
def test_r5_004b_structurally_invalid_creation_is_atomic(client, qa_manager, db_session, invalid):
    event_count = db_session.scalar(select(func.count()).select_from(Event))
    with independent_sessions(db_session) as independent:
        creation = independent.post("/api/v1/events", headers=qa_manager, json={
            "name": "Minimal structural event", "starts_at": OPEN, "ends_at": CLOSE, "timezone": "Asia/Jerusalem", **invalid,
        })
        assert creation.status_code == 422, creation.text
        assert independent.get("/api/v1/events", headers=qa_manager).json() == []
    assert db_session.scalar(select(func.count()).select_from(Event)) == event_count


def test_r5_005b_006_008_ready_invalidation_and_ready_archive(client, qa_manager):
    root, _, room = scheduled_event(client, qa_manager)
    valid = client.post(f"{root}/activities/validate", headers=qa_manager)
    assert valid.json()["feasible"]
    assert event_state(client, root, qa_manager)[0]["event"]["status"] == "READY"
    room_patch = {"name": "Room A", "code": "ROOM-A", "kind": "ROOM", "capacity": 79}
    reduced = client.patch(f"{root}/resources/{room}", headers={**qa_manager, "If-Match": "2"}, json=room_patch)
    assert reduced.is_success, reduced.text
    invalid, entries = event_state(client, root, qa_manager)
    assert invalid["event"]["status"] == "DRAFT" and len(entries) == 3
    assert not invalid["validation"]["feasible"]
    assert action(client, root, qa_manager, 3, "activate").status_code == 409
    restored = client.patch(f"{root}/resources/{room}", headers={**qa_manager, "If-Match": "3"},
                            json={**room_patch, "capacity": 100})
    assert restored.is_success, restored.text
    assert event_state(client, root, qa_manager)[0]["event"]["status"] == "DRAFT"
    assert client.post(f"{root}/activities/validate", headers=qa_manager).json()["feasible"]
    assert event_state(client, root, qa_manager)[0]["event"]["status"] == "READY"
    assert action(client, root, qa_manager, 4, "archive").json()["status"] == "ARCHIVED"
    after, ledger = event_state(client, root, qa_manager)
    assert after["event"]["version"] == len(ledger) == 5
    assert ledger[0]["action"] == "EVENT_ARCHIVED"


def test_r5_012b_privacy_of_uncommitted_ai_draft(client, qa_manager):
    prepared = client.post("/api/v1/event-drafts/interpret", headers=qa_manager,
                           json={"text": "A confidential QA workshop draft"})
    assert prepared.status_code == 200, prepared.text
    draft = prepared.json()
    foreign = {"Authorization": "Bearer " + register(client).json()["access_token"]}
    url = f"/api/v1/event-drafts/{draft['id']}"
    assert client.get(url, headers=foreign).status_code == 404
    payload = {"base_version": draft["version"], "draft": draft["draft"]}
    assert client.patch(url, headers=foreign, json=payload).status_code == 404
    assert client.post(f"{url}/clarify", headers=foreign, json={**payload, "text": "Change the date."}).status_code == 404
    assert client.get(url, headers=qa_manager).json() == draft


def test_r5_012a_nested_incident_and_proposal_ownership(client, manager_headers, event_id, qa_manager, viewer_headers):
    from tests.conftest import create_and_analyze_incident

    incident, proposal = create_and_analyze_incident(client, manager_headers, event_id)
    start = event_state(client, f"/api/v1/events/{event_id}", manager_headers)
    incident_root = f"/api/v1/incidents/{incident['id']}"
    proposal_root = f"/api/v1/proposals/{proposal['id']}"
    for path in (incident_root, f"{incident_root}/proposals"):
        assert client.get(path, headers=qa_manager).status_code == 404
        assert client.get(path, headers=viewer_headers).status_code == 404
        assert client.get(path, headers=manager_headers).status_code == 200
    for path in (f"{incident_root}/interpret", f"{incident_root}/generate", f"{incident_root}/cancel",
                 f"{proposal_root}/approve", f"{proposal_root}/reject", f"{proposal_root}/explain"):
        for headers, expected in (({}, 401), (qa_manager, 404), (viewer_headers, 403)):
            request_headers = {**headers, "If-Match": str(start[0]["event"]["version"])}
            payload = {"base_version": start[0]["event"]["version"]} if path.endswith("/approve") else None
            response = client.post(path, headers=request_headers, json=payload)
            assert response.status_code == expected, (path, response.text)
    assert event_state(client, f"/api/v1/events/{event_id}", manager_headers) == start


@pytest.mark.parametrize("operation", ["activity", "resource", "planning_rules", "archive"])
def test_r5_013a_concurrent_workspace_writes_are_versioned(client, qa_manager, db_session, operation):
    root, activity, room = scheduled_event(client, qa_manager)
    before, audit = event_state(client, root, qa_manager)
    version = before["event"]["version"]

    def write(test_client, headers, marker):
        if operation == "activity":
            return test_client.patch(f"{root}/activities/{activity}", headers=headers, json={"title": f"Opening {marker}"})
        if operation == "resource":
            return test_client.patch(f"{root}/resources/{room}", headers=headers, json={
                "name": f"Room {marker}", "code": "ROOM-A", "kind": "ROOM", "capacity": 100,
            })
        if operation == "planning_rules":
            return test_client.patch(f"{root}/planning-rules", headers=headers, json={
                "preferences": [f"Preference {marker}"],
            })
        return test_client.post(f"{root}/archive", headers=headers)

    with independent_sessions(db_session) as independent, ThreadPoolExecutor(max_workers=2) as workers:
        missing = write(independent, qa_manager, "Missing")
        assert missing.status_code == 428 and missing.json()["detail"]["code"] == "VERSION_REQUIRED"
        current = {**qa_manager, "If-Match": str(version)}
        stale = write(independent, {**qa_manager, "If-Match": str(version - 1)}, "Stale first")
        assert stale.status_code == 409 and stale.json()["detail"]["current_version"] == version
        assert event_state(independent, root, qa_manager) == (before, audit)
        barrier = Barrier(2, timeout=15)

        def competing_write(marker):
            barrier.wait()
            return write(independent, current, marker)

        results = list(workers.map(competing_write, ("First", "Second")))
        assert sorted(result.status_code for result in results) == [200, 409]
        after, ledger = event_state(independent, root, qa_manager)
        assert after["event"]["version"] == version + 1
        assert ledger[1:] == audit
        assert (ledger[0]["old_version"], ledger[0]["new_version"]) == (version, version + 1)
        assert after["validation"]["feasible"]
        stale = write(independent, current, "Unrefreshed")
        assert stale.status_code == 409
        assert stale.json()["detail"]["current_version"] == version + 1
        assert event_state(independent, root, qa_manager) == (after, ledger)


@pytest.mark.parametrize(
    "same_proposal", [True, False], ids=["same-proposal", "competing-proposals"],
)
def test_r6_015b_concurrent_recovery_approval_commits_one_version(
    client, manager_headers, event_id, db_session, same_proposal,
):
    from tests.conftest import create_and_analyze_incident

    incident, first = create_and_analyze_incident(client, manager_headers, event_id)
    incident_path = f"/api/v1/incidents/{incident['id']}"
    options = client.get(f"{incident_path}/proposals", headers=manager_headers).json()
    other = first if same_proposal else next(row for row in options if row["id"] != first["id"])
    assert other["base_version"] == first["base_version"]
    root = f"/api/v1/events/{event_id}"
    before, audit = event_state(client, root, manager_headers)
    barrier = Barrier(2, timeout=15)
    with independent_sessions(db_session) as independent, ThreadPoolExecutor(2) as workers:
        def submit(proposal):
            barrier.wait()
            return independent.post(
                f"/api/v1/proposals/{proposal['id']}/approve", headers=manager_headers,
                json={"base_version": proposal["base_version"]},
            )

        replies = list(workers.map(submit, (first, other)))
        after, history = event_state(independent, root, manager_headers)
        resolved = independent.get(incident_path, headers=manager_headers)
    assert sorted(reply.status_code for reply in replies) == [200, 409]
    assert resolved.json()["status"] == "RESOLVED"
    assert after["validation"]["feasible"]
    assert after["event"]["version"] == before["event"]["version"] + 1
    assert history[1:] == audit
    assert history[0]["proposal_id"] in {first["id"], other["id"]}
