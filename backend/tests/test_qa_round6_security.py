import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path
from statistics import median
from threading import Barrier
from time import perf_counter
from unittest.mock import patch
from uuid import uuid4

import jwt
import pytest
from fastapi import HTTPException
from fastapi.routing import APIRoute
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.orm import sessionmaker

from app import database, main
from app.ai.agents import ImpactNarrator
from app.ai.providers import AIProviderError
from app.config import Settings
from app.database import build_engine, get_db
from app.models import Event, User, UserRole
from app.scripts.bootstrap_admin import bootstrap_admin
from app.security import create_access_token, decode_access_token, verify_password
from app.services.auth_admission import AuthAdmission
from tests.conftest import create_and_analyze_incident
from tests.test_operational_continuity import make_event
from tests.test_qa_round3 import at, equipment_event
from tests.test_qa_round4_simulations import authoritative_state
from tests.test_qa_round5_screens import event_state, independent_sessions
from tests.test_v4_workflows import register

PRODUCTION_OPTIONS = {
    "environment": "production",
    "database_url": "postgresql+psycopg://qa:placeholder@db.example.com/qa",
    "jwt_secret": "qa6-local-test-only-signing-secret-value",
    "cors_origins": ["https://workspace.example.com", "https://other.example.com:8443"],
    "ai_provider": "gemini",
    "enable_demo_seed": False,
    "log_level": "INFO",
    "log_raw_incident_text": False,
}


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("jwt_secret", "under-minimum"),
        ("jwt_secret", "development-only-secret-change-before-deploy"),
        ("database_url", "sqlite:///:memory:"),
        ("ai_provider", "mock"),
        ("enable_demo_seed", True),
        ("cors_origins", ["*"]),
        ("cors_origins", ["http://workspace.example.com"]),
        ("cors_origins", ["https://workspace.example.com/page"]),
        ("cors_origins", ["https://workspace.example.com:wrong"]),
        ("log_raw_incident_text", True),
        ("jwt_algorithm", "unsupported"),
        ("access_token_minutes", 0),
        ("ai_timeout_seconds", float("inf")),
        ("ai_workflow_seconds", -1),
        ("ai_requests_per_minute", 0),
        ("ai_requests_per_day", -1),
        ("ai_input_tokens_per_minute", 0),
        ("ai_max_prompt_bytes", 10**9),
        ("ai_max_output_tokens", 0),
        ("ai_impact_weights", (80, 30, 0, -10)),
    ],
)
def test_r6_001b_production_settings_reject_invalid_boundaries(field, value):
    options = {**PRODUCTION_OPTIONS, field: value}
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **options)


def test_r6_001b_valid_production_and_development_settings():
    production = Settings(_env_file=None, **PRODUCTION_OPTIONS)
    assert production.cors_origins == PRODUCTION_OPTIONS["cors_origins"]
    assert production.ai_provider == "gemini"
    development = Settings(
        _env_file=None,
        environment="development",
        ai_provider="gemini",
        database_url="sqlite:///:memory:",
        cors_origins=["http://localhost:5173"],
    )
    assert development.ai_requests_per_minute == 15
    assert development.ai_requests_per_day == 500


def test_r6_003b_jwt_contract_explicitly_requires_issued_claims():
    settings = Settings(_env_file=None)
    issued = create_access_token(subject="qa6-account", role="MANAGER", settings=settings)
    assert decode_access_token(issued, settings)["sub"] == "qa6-account"
    with patch("app.security.jwt.decode", wraps=jwt.decode) as verify:
        decode_access_token(issued, settings)
    kwargs = verify.call_args.kwargs
    assert kwargs["algorithms"] == [settings.jwt_algorithm]
    assert kwargs["issuer"] == "missionflow-api"
    assert kwargs["audience"] == "missionflow-web"
    assert set(kwargs["options"]["require"]) == {"sub", "iat", "exp", "iss", "aud"}


def test_r6_003b_incomplete_or_expired_synthetic_sessions_cannot_read_owned_portfolio(
    client, manager_headers
):
    settings = main.settings
    path = "/api/v1/events"
    assert client.get(path, headers=manager_headers).status_code == 200
    issued = decode_access_token(manager_headers["Authorization"].split()[1], settings)
    now = datetime.now(UTC)
    variations = [
        {**issued, "iat": now - timedelta(hours=2), "exp": now - timedelta(minutes=1)},
        {**issued, "iat": now + timedelta(minutes=1)},
        {**issued, "aud": "qa6-different-audience"},
        {**issued, "iss": "qa6-different-issuer"},
        {**issued, "sub": False},
        {**issued, "iat": str(issued["iat"])},
        {**issued, "exp": str(issued["exp"])},
        *[
            {name: value for name, value in issued.items() if name != omitted}
            for omitted in ("sub", "iat", "exp", "iss", "aud")
        ],
    ]
    candidates = [
        jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)
        for payload in variations
    ]
    candidates += [
        "ordinary-incomplete-token",
        jwt.encode(issued, "qa6-unrelated-test-signing-secret", algorithm="HS256"),
    ]
    other_algorithm = "HS512" if settings.jwt_algorithm != "HS512" else "HS256"
    candidates.append(jwt.encode(issued, settings.jwt_secret, algorithm=other_algorithm))
    for token in candidates:
        result = client.get(path, headers={"Authorization": "Bearer " + token})
        assert result.status_code == 401
        assert set(result.json()) == {"detail"}
        assert result.json()["detail"]["code"] == "UNAUTHENTICATED"


def test_r6_005d_010c_api_headers_and_correlation_on_expected_responses(client):
    origin = main.settings.cors_origins[0]
    unlisted = "https://qa6-unlisted-origin.invalid"
    path = "/api/v1/events"
    allowed = client.options(
        path,
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "PATCH",
            "Access-Control-Request-Headers": "authorization, content-type, if-match",
        },
    )
    assert allowed.status_code == 200
    assert allowed.headers["Access-Control-Allow-Origin"] == origin
    assert "authorization" in allowed.headers["Access-Control-Allow-Headers"].lower()
    blocked = client.options(
        path, headers={"Origin": unlisted, "Access-Control-Request-Method": "POST"}
    )
    assert blocked.status_code == 400 and "Access-Control-Allow-Origin" not in blocked.headers
    requested = uuid4().hex
    denied = client.get(path, headers={"Origin": origin, "X-Request-ID": requested})
    assert denied.status_code == 401 and denied.json()["detail"]["code"] == "UNAUTHENTICATED"
    assert denied.json()["detail"]["request_id"] == denied.headers["X-Request-ID"] == requested
    assert denied.headers["Access-Control-Allow-Origin"] == origin
    assert denied.headers["Cache-Control"] == "no-store"
    assert denied.headers["X-Content-Type-Options"] == "nosniff"
    normalized = client.get(
        path, headers={"Origin": unlisted, "X-Request-ID": "qa6 invalid spaces"}
    )
    assert normalized.status_code == 401 and "Access-Control-Allow-Origin" not in normalized.headers
    assert normalized.headers["X-Request-ID"] != "qa6 invalid spaces"
    assert normalized.json()["detail"]["request_id"] == normalized.headers["X-Request-ID"]


def test_r6_010c_injected_internal_failure_is_redacted_and_readable_to_allowed_client(
    client, monkeypatch, caplog
):
    marker = "qa6-private-diagnostic-canary"
    origin = main.settings.cors_origins[0]

    def failing_database():
        raise RuntimeError(marker)

    monkeypatch.setattr(main.settings, "environment", "development")
    monkeypatch.setitem(main.app.dependency_overrides, get_db, failing_database)
    request_id = uuid4().hex
    response = client.get("/api/v1/events", headers={"Origin": origin, "X-Request-ID": request_id})
    assert response.status_code == 500
    assert response.json()["detail"] == {
        "code": "SERVER_ERROR",
        "message": "The request could not be completed.",
        "request_id": request_id,
    }
    assert marker not in response.text and marker not in caplog.text
    assert request_id in caplog.text and "RuntimeError" in caplog.text
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["Access-Control-Allow-Origin"] == origin


def test_r6_010a_bootstrap_requires_explicit_settings_and_cannot_promote_a_viewer(
    client,
    db_session,
    viewer_headers,
):
    settings = Settings(
        _env_file=None,
        **PRODUCTION_OPTIONS,
        bootstrap_admin_email=" QA6.Bootstrap@example.com ",
        bootstrap_admin_password="DisposableBootstrapFixture123!",
    )
    no_bootstrap = settings.model_copy(
        update={
            "bootstrap_admin_email": None,
            "bootstrap_admin_password": None,
        }
    )
    assert bootstrap_admin(db_session, no_bootstrap) is False
    existing_viewer = client.get("/api/v1/auth/me", headers=viewer_headers).json()
    duplicate = settings.model_copy(update={"bootstrap_admin_email": existing_viewer["email"]})
    with pytest.raises(RuntimeError, match="non-manager account"):
        bootstrap_admin(db_session, duplicate)
    assert client.get("/api/v1/auth/me", headers=viewer_headers).json() == existing_viewer
    assert bootstrap_admin(db_session, settings)
    assert not bootstrap_admin(db_session, settings)
    row = db_session.scalar(select(User).where(User.email == "qa6.bootstrap@example.com"))
    assert row and row.role == UserRole.MANAGER and row.is_active
    assert verify_password(settings.bootstrap_admin_password, row.password_hash)

    assert main.app.debug is False
    docs = client.get("/openapi.json")
    assert docs.status_code == 200 and "/api/v1/events" in docs.json()["paths"]
    assert settings.bootstrap_admin_password not in docs.text
    assert settings.database_url not in docs.text
    assert client.get("/health").json() == {
        "service": "missionflow-api",
        "status": "ok",
        "version": main.app.version,
    }


def test_r6_010c_api_errors_keep_their_correlation_and_browser_headers(
    client,
    manager_headers,
    event_id,
    monkeypatch,
):
    origin = main.settings.cors_origins[0]
    root = f"/api/v1/events/{event_id}"
    before = client.get(f"{root}/snapshot", headers=manager_headers).json()
    version = before["event"]["version"]

    def provider_unavailable(*_args):
        raise AIProviderError(
            "AI_RATE_LIMIT",
            "The provider is temporarily busy.",
            retryable=True,
            retry_after=17,
        )

    monkeypatch.setattr("app.api.planning.orchestrator", provider_unavailable)
    for method, path, extra, payload, status, code in (
        ("PATCH", root, {"If-Match": str(version)}, {"name": []}, 422, "INVALID_REQUEST"),
        (
            "PATCH",
            root,
            {"If-Match": str(version - 1)},
            {"name": "Stale edit"},
            409,
            "STALE_EVENT_VERSION",
        ),
        ("GET", f"/api/v1/events/{uuid4()}/snapshot", {}, None, 404, "NOT_FOUND"),
        (
            "POST",
            f"{root}/schedule/plan",
            {"If-Match": str(version)},
            {"text": "Build the schedule."},
            429,
            "AI_RATE_LIMIT",
        ),
    ):
        request_id = uuid4().hex
        response = client.request(
            method,
            path,
            headers={**manager_headers, **extra, "Origin": origin, "X-Request-ID": request_id},
            json=payload,
        )
        assert response.status_code == status, response.text
        assert response.json()["detail"]["code"] == code
        assert (
            response.json()["detail"]["request_id"]
            == response.headers["X-Request-ID"]
            == request_id
        )
        assert response.headers["Access-Control-Allow-Origin"] == origin
        assert response.headers["Cache-Control"] == "no-store"
        assert response.headers["X-Content-Type-Options"] == "nosniff"
        assert response.json()["detail"]["message"]
        assert "Traceback" not in response.text and "sqlite" not in response.text.lower()
        if status == 429:
            assert response.headers["Retry-After"] == "17"
            assert response.json()["detail"]["retryable"] is True

    denied = client.patch(
        root,
        headers={"Origin": "https://qa6-unlisted-origin.invalid", "If-Match": str(version)},
        json={"name": "Uncredentialed edit"},
    )
    assert denied.status_code == 401 and "Access-Control-Allow-Origin" not in denied.headers
    assert client.get(f"{root}/snapshot", headers=manager_headers).json() == before


def test_r6_003b_current_account_status_and_role_apply_to_issued_session(client, db_session):
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "qa6-account-state@example.com",
            "full_name": "QA6 Account State",
            "password": "Qa6DisposablePassword!",
            "password_confirmation": "Qa6DisposablePassword!",
        },
    )
    assert response.status_code == 201
    identity = response.json()
    headers = {"Authorization": "Bearer " + identity["access_token"]}
    user = db_session.get(User, identity["user"]["id"])
    assert client.get("/api/v1/auth/me", headers=headers).json()["role"] == "MANAGER"
    user.role = UserRole.VIEWER
    db_session.commit()
    assert client.get("/api/v1/auth/me", headers=headers).json()["role"] == "VIEWER"
    denied = client.post(
        "/api/v1/events",
        headers=headers,
        json={
            "name": "QA6 Permission Contract",
            "timezone": "UTC",
            "starts_at": "2027-05-20T09:00:00Z",
            "ends_at": "2027-05-20T17:00:00Z",
        },
    )
    assert denied.status_code == 403
    assert client.get("/api/v1/events", headers=headers).json() == []
    user.is_active = False
    db_session.commit()
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 401
    db_session.delete(user)
    db_session.commit()
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 401


def test_r6_003a_verified_passwords_are_salted_and_generic_failure_has_one_verification(
    client,
    db_session,
    monkeypatch,
    record_property,
):
    from app.api import auth

    password = "Qa6DisposablePassword!"
    users = []
    for name in ("First", "Second"):
        response = client.post(
            "/api/v1/auth/register",
            json={
                "email": f" qa6-{name}@example.com ",
                "full_name": f"  QA6 {name}  ",
                "password": password,
                "password_confirmation": password,
            },
        )
        assert response.status_code == 201
        assert password not in response.text
        identity = response.json()["user"]
        assert identity["email"] == f"qa6-{name.lower()}@example.com"
        assert identity["full_name"] == f"QA6 {name}"
        users.append(db_session.get(User, identity["id"]))
    assert users[0].password_hash != users[1].password_hash
    assert all(verify_password(password, user.password_hash) for user in users)
    users[1].is_active = False
    db_session.commit()
    seen = []
    original = auth.verify_password

    def checked(*args):
        seen.append(True)
        return original(*args)

    monkeypatch.setattr(auth, "verify_password", checked)
    addresses = {
        "active": users[0].email,
        "inactive": users[1].email,
        "absent": "qa6-absent@example.com",
    }
    elapsed = {category: [] for category in addresses}
    for _ in range(5):
        for category, email in addresses.items():
            start = perf_counter()
            result = client.post(
                "/api/v1/auth/login", json={"email": email, "password": "Qa6WrongPassword!"}
            )
            elapsed[category].append(round((perf_counter() - start) * 1000, 2))
            assert result.status_code == 401
            assert result.json()["detail"]["message"] == "Invalid email or password"
    assert len(seen) == 15
    for category, timings in elapsed.items():
        record_property(f"{category}_samples_ms", str(timings))
        record_property(f"{category}_median_ms", median(timings))


def test_r6_003c_auth_admission_checks_account_client_and_expiry():
    now = 20.0
    settings = Settings(
        _env_file=None, auth_login_limits=(2, 3, 5), auth_registration_limits=(3, 3, 5)
    )
    admission = AuthAdmission(settings, clock=lambda: now)
    for _ in range(2):
        with admission.admit("login", "qa6-a@example.com", "fixture-a"):
            pass
    with (
        pytest.raises(HTTPException) as rejected,
        admission.admit("login", "qa6-a@example.com", "fixture-b"),
    ):
        pass
    assert rejected.value.status_code == 429 and rejected.value.headers == {"Retry-After": "60"}
    with admission.admit("login", "qa6-b@example.com", "fixture-a"):
        pass
    with pytest.raises(HTTPException), admission.admit("login", "qa6-c@example.com", "fixture-a"):
        pass
    for _ in range(3):
        with admission.admit("register", "qa6-d@example.com", "fixture-a"):
            pass
    with (
        pytest.raises(HTTPException),
        admission.admit("register", "qa6-e@example.com", "fixture-a"),
    ):
        pass
    now += settings.auth_attempt_window_seconds
    with admission.admit("register", "qa6-e@example.com", "fixture-a"):
        pass
    with admission.admit("login", "qa6-a@example.com", "fixture-a"):
        pass


def test_r6_003c_auth_admission_global_limit_and_hash_slots():
    settings = Settings(_env_file=None, auth_login_limits=(3, 3, 3), auth_max_concurrent_hashes=8)
    admission = AuthAdmission(settings, clock=lambda: 10)
    ready = Barrier(6)

    def submit(index):
        ready.wait(timeout=10)
        try:
            with admission.admit("login", f"qa6-{index}@example.com", f"fixture-{index}"):
                return True
        except HTTPException as error:
            assert error.status_code == 429
            return False

    with ThreadPoolExecutor(max_workers=6) as pool:
        assert sum(pool.map(submit, range(6))) == 3
    capped = AuthAdmission(settings.model_copy(update={"auth_max_concurrent_hashes": 1}))
    with capped.admit("login", "qa6-a@example.com", "fixture-a"):
        with (
            pytest.raises(HTTPException) as blocked,
            capped.admit("register", "qa6-b@example.com", "fixture-b"),
        ):
            pass
        assert blocked.value.headers == {"Retry-After": "1"}
    with capped.admit("register", "qa6-b@example.com", "fixture-b"):
        pass


def test_r6_003c_login_throttle_is_typed_and_recovers(client, monkeypatch):
    settings = Settings(_env_file=None, auth_login_limits=(1, 5, 10))
    clock = [0.0]
    monkeypatch.setattr(
        main.app.state, "auth_admission", AuthAdmission(settings, clock=lambda: clock[0])
    )
    credentials = {"email": "manager@missionflow.ai", "password": "MissionFlowDemo!"}
    assert client.post("/api/v1/auth/login", json=credentials).status_code == 200
    limited = client.post(
        "/api/v1/auth/login", json={**credentials, "email": " MANAGER@missionflow.ai "}
    )
    assert limited.status_code == 429
    assert limited.headers["Retry-After"] == "60"
    assert limited.json()["detail"]["code"] == "AUTH_RATE_LIMIT"
    clock[0] = 60
    assert client.post("/api/v1/auth/login", json=credentials).status_code == 200


def test_r6_001a_019c_ready_reports_migration_state_without_disclosing_database(
    client, monkeypatch
):
    engine = build_engine("sqlite:///:memory:")
    monkeypatch.setattr(main, "engine", engine)
    try:
        assert client.get("/health").json()["status"] == "ok"
        missing = client.get("/ready")
        assert missing.status_code == 503 and missing.json() == {"status": "unavailable"}
        with engine.begin() as connection:
            connection.execute(
                text("CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY)")
            )
            connection.execute(text("INSERT INTO alembic_version VALUES ('qa6_previous_revision')"))
        outdated = client.get("/ready")
        assert outdated.status_code == 503 and outdated.json() == {"status": "migration_required"}
        with engine.begin() as connection:
            connection.execute(text("DELETE FROM alembic_version"))
            for head in main.migration_heads():
                connection.execute(
                    text("INSERT INTO alembic_version VALUES (:revision)"), {"revision": head}
                )
        assert client.get("/ready").json() == {"status": "ready"}
        with patch.object(
            engine, "connect", side_effect=RuntimeError("QA6 synthetic connection failure")
        ):
            offline = client.get("/ready")
            assert offline.status_code == 503 and offline.json() == {"status": "unavailable"}
            assert client.get("/health").json()["status"] == "ok"
        assert client.get("/ready").json() == {"status": "ready"}
    finally:
        engine.dispose()


def dependency_names(dependant):
    for dependency in dependant.dependencies:
        yield getattr(dependency.call, "__name__", "")
        yield from dependency_names(dependency)


def route_permission(name):
    inventory = []
    for route in main.app.routes:
        if not isinstance(route, APIRoute):
            continue
        names = set(dependency_names(route.dependant))
        permission = (
            "require_manager"
            if "require_manager" in names
            else "get_current_user"
            if "get_current_user" in names
            else None
        )
        if permission != name:
            continue
        path = route.path.format(
            **{parameter.name: str(uuid4()) for parameter in route.dependant.path_params}
        )
        for method in sorted(route.methods or []):
            inventory.append(pytest.param(method, path, id=f"{method} {route.path}"))
    assert inventory
    return inventory


@pytest.mark.parametrize(("method", "path"), route_permission("require_manager"))
def test_r6_002c_004a_manager_routes_require_current_role(client, viewer_headers, method, path):
    assert client.request(method, path).status_code == 401
    assert (
        client.request(
            method, path, headers={"Authorization": "Bearer invalid-test-session"}
        ).status_code
        == 401
    )
    denied = client.request(method, path, headers=viewer_headers)
    assert denied.status_code == 403
    assert denied.json()["detail"]["code"] == "FORBIDDEN"


@pytest.mark.parametrize(("method", "path"), route_permission("get_current_user"))
def test_r6_002c_004a_authenticated_reads_require_session(client, method, path):
    assert client.request(method, path).status_code == 401
    assert (
        client.request(
            method, path, headers={"Authorization": "Bearer invalid-test-session"}
        ).status_code
        == 401
    )


def test_r6_002c_inventory_includes_workflow_routes_with_nested_authentication():
    manager_routes = {item.id for item in route_permission("require_manager")}
    assert {
        "POST /api/v1/event-drafts/interpret",
        "POST /api/v1/incidents/{incident_id}/generate",
        "POST /api/v1/events/{event_id}/simulate",
        "POST /api/v1/events/{event_id}/simulate/narrate",
    } <= manager_routes


def test_r6_004a_generated_read_matrix_for_owned_and_ordinary_account_access(
    client,
    db_session,
    manager_headers,
    viewer_headers,
    event_id,
    record_property,
):
    second = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "QA isolated reader",
            "email": "qa6-independent-reader@example.com",
            "password": "QAContractFixture2027!",
            "password_confirmation": "QAContractFixture2027!",
        },
    )
    assert second.status_code == 201
    foreign = {"Authorization": f"Bearer {second.json()['access_token']}"}
    incident, _ = create_and_analyze_incident(client, manager_headers, event_id)
    draft = client.post(
        "/api/v1/event-drafts/interpret",
        headers=manager_headers,
        json={"text": "A private event planning draft."},
    )
    assert draft.status_code == 200
    ids = {"event_id": event_id, "incident_id": incident["id"], "draft_id": draft.json()["id"]}
    snapshot = f"/api/v1/events/{event_id}/snapshot"
    history = f"/api/v1/events/{event_id}/history"
    before = [client.get(path, headers=manager_headers).json() for path in (snapshot, history)]
    read_routes = {
        item.id: permission
        for permission in ("require_manager", "get_current_user")
        for item in route_permission(permission)
        if item.values[0] == "GET"
    }
    assert len(read_routes) == 10
    matrix = []
    for route, permission in read_routes.items():
        path = route.removeprefix("GET ").format(**ids)
        own_response = client.get(path, headers=manager_headers)
        assert own_response.status_code == 200, route
        other_response = client.get(path, headers=foreign)
        foreign_expected = 200 if path in {"/api/v1/auth/me", "/api/v1/events"} else 404
        assert other_response.status_code == foreign_expected, route
        if path == "/api/v1/auth/me":
            assert own_response.json()["id"] != other_response.json()["id"]
        elif path == "/api/v1/events":
            assert other_response.json() == []
        else:
            assert event_id not in other_response.text
        expected_viewer = 403 if permission == "require_manager" else foreign_expected
        assert client.get(path, headers=viewer_headers).status_code == expected_viewer, route
        matrix.append(
            {
                "route": route,
                "owner": 200,
                "other_owner": foreign_expected,
                "viewer_without_ownership": expected_viewer,
            }
        )
    assert [
        client.get(path, headers=manager_headers).json() for path in (snapshot, history)
    ] == before

    viewer = db_session.scalar(select(User).where(User.role == UserRole.VIEWER))
    event = db_session.get(Event, event_id)
    assert viewer is not None and event is not None
    event.created_by_id = viewer.id  # Test fixture assigns a legitimate read-only owner.
    db_session.commit()
    assert client.get(snapshot, headers=viewer_headers).status_code == 200
    assert client.get(history, headers=viewer_headers).status_code == 200
    assert client.get(snapshot, headers=manager_headers).status_code == 404
    viewer.is_active = False
    db_session.commit()
    for route in read_routes:
        path = route.removeprefix("GET ").format(**ids)
        assert client.get(path, headers=viewer_headers).status_code == 401, route
    record_property("authenticated_read_matrix", json.dumps(matrix))


def test_r6_002c_004a_versioned_workspace_routes_distinguish_the_current_actor(
    client,
    db_session,
    manager_headers,
    viewer_headers,
    record_property,
):
    root, _, _, _ = equipment_event(client, manager_headers)
    foreign = register(client, "qa6-independent-writer@example.com")
    foreign_root, _, _, _ = equipment_event(client, foreign)
    inactive = register(client, "qa6-inactive-writer@example.com")
    inactive_id = client.get("/api/v1/auth/me", headers=inactive).json()["id"]
    account = db_session.get(User, inactive_id)
    assert account is not None
    account.is_active = False
    db_session.commit()

    matrix = []
    with independent_sessions(db_session) as isolated:
        foreign_before = event_state(isolated, foreign_root, foreign)

        def verify(method, suffix, expected, payload=None, *, writes_event=True):
            before, history = event_state(isolated, root, manager_headers)
            version = before["event"]["version"]
            path = root + suffix
            observed = {}
            for label, identity, status in (
                ("foreign", foreign, 404),
                ("viewer", viewer_headers, 403),
                ("inactive", inactive, 401),
                ("owner", manager_headers, expected),
            ):
                response = isolated.request(
                    method,
                    path,
                    headers={**identity, "If-Match": str(version)},
                    json=payload,
                )
                observed[label] = response.status_code
                assert response.status_code == status, (method, suffix, response.text)
                if label != "owner":
                    assert event_state(isolated, root, manager_headers) == (before, history)
                    assert event_state(isolated, foreign_root, foreign) == foreign_before
            after, audited = event_state(isolated, root, manager_headers)
            if writes_event:
                assert after["event"]["version"] == version + 1
                assert len(audited) == len(history) + 1
            else:
                assert after["event"]["status"] == "READY"
                after["event"]["status"] = before["event"]["status"]
                after["event"]["updated_at"] = before["event"]["updated_at"]
                assert (after, audited) == (before, history)
            matrix.append({"operation": f"{method} {suffix or 'event'}", **observed})
            return response

        verify("PATCH", "", 200, {"description": "Owned workshop description"})
        room = {"name": "Practice Hall", "code": "PRACTICE", "kind": "ROOM", "capacity": 75}
        new_room = verify("POST", "/resources", 201, room).json()
        room_path = f"/resources/{new_room['id']}"
        verify("PATCH", room_path, 200, {**room, "capacity": 80})
        talk = {"title": "Practice talk", "code": "PRACTICE", "duration_minutes": 30}
        new_activity = verify("POST", "/activities", 201, talk).json()
        activity_path = f"/activities/{new_activity['id']}"
        verify("PATCH", activity_path, 200, {"title": "Revised practice talk"})
        verify("DELETE", activity_path, 204)
        verify("DELETE", room_path, 204)
        verify("PATCH", "/planning-rules", 200, {"preferences": ["Keep workshops together."]})
        checked = verify("POST", "/activities/validate", 200, writes_event=False)
        assert checked.json()["feasible"]
        verify("POST", "/activate", 200)
        verify("POST", "/complete", 200)
        verify("POST", "/archive", 200)
        assert event_state(isolated, foreign_root, foreign) == foreign_before
    record_property("owned_write_permission_matrix", json.dumps(matrix))


def test_r6_002c_004a_ai_workflow_operations_respect_owner_and_current_role(
    client,
    db_session,
    manager_headers,
    viewer_headers,
    monkeypatch,
    record_property,
):
    owner = manager_headers
    foreign = register(client, "qa6-workflow-foreign@example.com")
    inactive = register(client, "qa6-workflow-inactive@example.com")
    account = db_session.get(User, client.get("/api/v1/auth/me", headers=inactive).json()["id"])
    account.is_active = False
    db_session.commit()
    root, _, _, projector = equipment_event(client, owner)
    other_root, _, _, _ = equipment_event(client, foreign)
    schedule_root, _, _, _ = make_event(client, owner)
    matrix = []
    draft_paths = []

    with independent_sessions(db_session) as isolated:

        def read_state():
            return (
                authoritative_state(isolated, root, owner),
                authoritative_state(isolated, other_root, foreign),
                authoritative_state(isolated, schedule_root, owner),
                [isolated.get(path, headers=owner).json() for path in draft_paths],
                isolated.get("/api/v1/events", headers=owner).json(),
            )

        def verify(method, path, payload=None, *, expected=200, version=None, scoped=True):
            before = read_state()
            actors = [("viewer", viewer_headers, 403), ("inactive", inactive, 401)]
            if scoped:
                actors.insert(0, ("foreign", foreign, 404))
            observed = {}
            for name, identity, code in [*actors, ("owner", owner, expected)]:
                headers = {**identity}
                if version is not None:
                    headers["If-Match"] = str(version)
                result = isolated.request(method, path, headers=headers, json=payload)
                observed[name] = result.status_code
                assert result.status_code == code, (method, path, result.text)
                if name != "owner":
                    assert read_state() == before, (method, path, name)
            matrix.append({"operation": f"{method} {path}", **observed})
            return result.json()

        draft = verify(
            "POST",
            "/api/v1/event-drafts/interpret",
            {"text": "Plan a technology workshop."},
            scoped=False,
        )
        draft_path = f"/api/v1/event-drafts/{draft['id']}"
        draft_paths.append(draft_path)
        updated = verify(
            "PATCH",
            draft_path,
            {
                "base_version": draft["version"],
                "draft": {**draft["draft"], "name": "Owner workshop"},
            },
        )
        verify(
            "POST",
            f"{draft_path}/clarify",
            {
                "base_version": updated["version"],
                "draft": updated["draft"],
                "text": "There will be 40 participants.",
            },
        )
        created = verify(
            "POST",
            "/api/v1/events",
            {
                "name": "Independent workshop",
                "timezone": "UTC",
                "starts_at": "2027-08-03T09:00:00Z",
                "ends_at": "2027-08-03T16:00:00Z",
            },
            expected=201,
            scoped=False,
        )
        assert created["name"] == "Independent workshop"

        result = verify(
            "POST",
            f"{schedule_root}/schedule/plan",
            {"text": "Choose times and rooms automatically."},
            version=1,
        )
        assert result["status"] == "FEASIBLE" and result["proposals"]
        proposal = result["proposals"][0]
        verify("POST", f"/api/v1/proposals/{proposal['id']}/explain")
        verify(
            "POST",
            f"/api/v1/schedule-proposals/{proposal['id']}/approve",
            {"base_version": proposal["base_version"]},
        )

        incident = verify(
            "POST", f"{root}/incidents", {"raw_text": "One projector is unavailable."}, expected=201
        )
        path = f"/api/v1/incidents/{incident['id']}"
        for route in ("interpret", "analyze", "clarify"):
            verify("POST", f"{path}/{route}", {"text": "Review projector availability."})
        version = event_state(isolated, root, owner)[0]["event"]["version"]
        facts = {
            "type": "EQUIPMENT_UNAVAILABLE",
            "unavailability": {
                "resource_id": projector,
                "unavailable_quantity": 1,
                "starts_at": at("10:30"),
                "ends_at": at("13:00"),
            },
        }
        verify("POST", f"{path}/confirm", {"base_version": version, "facts": facts})
        generated = verify("POST", f"{path}/generate")
        assert generated["proposals"]
        selected = generated["proposals"][0]
        verify("POST", f"/api/v1/proposals/{selected['id']}/reject")
        replacement = verify("POST", f"{path}/generate")["proposals"][0]
        verify("POST", f"/api/v1/proposals/{replacement['id']}/approve", {"base_version": version})
        current = event_state(isolated, root, owner)[0]["event"]["version"]
        verify(
            "POST",
            f"{root}/resources/{projector}/outages/{incident['id']}/restore",
            version=current,
        )
        report = verify(
            "POST", f"{root}/incidents", {"raw_text": "Review a new report."}, expected=201
        )
        verify("POST", f"/api/v1/incidents/{report['id']}/cancel")

        verify(
            "POST", f"{root}/simulate/interpret", {"text": "What if a projector is unavailable?"}
        )
        baseline = authoritative_state(isolated, root, owner)
        current = event_state(isolated, root, owner)[0]["event"]["version"]
        original = ImpactNarrator.run

        async def delayed_narration(*_args, **_kwargs):
            raise AIProviderError("AI_TIMEOUT", "Controlled explanation timeout.")

        monkeypatch.setattr(ImpactNarrator, "run", delayed_narration)
        simulated = verify(
            "POST",
            f"{root}/simulate",
            {
                "base_version": current,
                "hypothesis": {"unavailability": [facts["unavailability"]]},
            },
        )
        monkeypatch.setattr(ImpactNarrator, "run", original)
        assert simulated["narration_retry_token"]
        verify("POST", f"{root}/simulate/narrate", {"token": simulated["narration_retry_token"]})
        assert authoritative_state(isolated, root, owner) == baseline
    record_property("workflow_permission_matrix", json.dumps(matrix))


@pytest.mark.parametrize(
    ("entity", "field", "maximum", "beyond"),
    [
        ("resource", "name", "ח" * 160, "ח" * 161),
        ("resource", "capacity", 1_000_000, 1_000_001),
        ("resource", "quantity", 100_000, 100_001),
        ("resource", "capabilities", ["display"] * 50, ["display"] * 51),
        ("activity", "title", "ס" * 200, "ס" * 201),
        ("activity", "description", "d" * 4000, "d" * 4001),
        ("activity", "expected_attendance", 1_000_000, 1_000_001),
        ("activity", "duration_minutes", 10_080, 10_081),
        ("activity", "priority", 5, 6),
        ("activity", "setup_minutes", 1440, 1441),
        ("activity", "teardown_minutes", 1440, 1441),
        ("incident", "raw_text", "ת" * 5000, "ת" * 5001),
    ],
    ids=[
        "room-name",
        "room-capacity",
        "resource-quantity",
        "resource-capabilities",
        "activity-title",
        "activity-description",
        "attendance",
        "duration",
        "priority",
        "setup",
        "teardown",
        "incident-text",
    ],
)
def test_r6_005a_exact_entity_boundaries(
    client,
    manager_headers,
    db_session,
    entity,
    field,
    maximum,
    beyond,
):
    root, _, _, _ = make_event(client, manager_headers)
    payloads = {
        "resource": {"name": "Practice room", "kind": "ROOM", "code": "EXTRA", "capacity": 50},
        "activity": {"title": "Practice session", "code": "EXTRA", "duration_minutes": 30},
        "incident": {"raw_text": "Review the practice session."},
    }
    with independent_sessions(db_session) as isolated:
        baseline = authoritative_state(isolated, root, manager_headers)
        version = baseline[1]["snapshot"]["event"]["version"]
        headers = {**manager_headers, "If-Match": str(version)}
        route = f"{root}/{entity}s" if entity != "activity" else f"{root}/activities"
        rejected = isolated.post(route, headers=headers, json={**payloads[entity], field: beyond})
        assert rejected.status_code == 422, rejected.text
        assert authoritative_state(isolated, root, manager_headers) == baseline
        accepted = isolated.post(route, headers=headers, json={**payloads[entity], field: maximum})
        assert accepted.status_code == 201, accepted.text
        assert accepted.json()[field] == maximum


def test_r6_008c_exact_utf8_narrative_limits_across_workflows(
    client,
    manager_headers,
    db_session,
    monkeypatch,
):
    from app.ai.providers import MockAIProvider

    root, _, _, _ = make_event(client, manager_headers)
    calls = []
    original = MockAIProvider.run
    original_incident = MockAIProvider.interpret_incident

    async def tracked(provider, role, instruction, data, schema):
        calls.append(role)
        return await original(provider, role, instruction, data, schema)

    async def tracked_incident(provider, raw_text, event_context):
        calls.append("incident_analyst")
        return await original_incident(provider, raw_text, event_context)

    monkeypatch.setattr(MockAIProvider, "run", tracked)
    monkeypatch.setattr(MockAIProvider, "interpret_incident", tracked_incident)
    report = client.post(
        f"{root}/incidents", headers=manager_headers, json={"raw_text": "Review an activity delay."}
    ).json()
    draft = client.post(
        "/api/v1/event-drafts/interpret",
        headers=manager_headers,
        json={"text": "Create a workshop."},
    ).json()
    text_value = "ת" * 5000
    with independent_sessions(db_session) as isolated:
        routes = [
            ("/api/v1/event-drafts/interpret", {}),
            (
                f"/api/v1/event-drafts/{draft['id']}/clarify",
                {"base_version": draft["version"], "draft": draft["draft"]},
            ),
            (f"{root}/schedule/plan", {}),
            (f"/api/v1/incidents/{report['id']}/interpret", {}),
            (f"{root}/simulate/interpret", {"answers": ["א" * 1500] * 5}),
        ]
        headers = {**manager_headers, "If-Match": "1"}
        for path, fields in routes:
            before = authoritative_state(isolated, root, manager_headers)
            count = len(calls)
            invalid = isolated.post(
                path, headers=headers, json={**fields, "text": text_value + "ת"}
            )
            assert invalid.status_code == 422, (path, invalid.text)
            assert len(calls) == count
            assert authoritative_state(isolated, root, manager_headers) == before
            valid = isolated.post(path, headers=headers, json={**fields, "text": text_value})
            assert valid.status_code == 200, (path, valid.text)
            assert len(calls) > count
            assert (
                authoritative_state(isolated, root, manager_headers)[1]["snapshot"]
                == before[1]["snapshot"]
            )
            assert (
                authoritative_state(isolated, root, manager_headers)[1]["history"]
                == before[1]["history"]
            )
        path = f"{root}/simulate/interpret"
        for answers in (["a"] * 6, ["א" * 1501]):
            count = len(calls)
            rejected = isolated.post(
                path, headers=headers, json={"text": "Review scenario.", "answers": answers}
            )
            assert rejected.status_code == 422 and len(calls) == count


def test_r6_004c_server_managed_identity_and_lifecycle_fields_are_not_editable(
    client,
    manager_headers,
    db_session,
):
    from app.ai.contracts import ClarifyDraft, DraftUpdate, ScenarioInput, ScenarioRun
    from app.schemas import (
        ActivityCreate,
        ActivityUpdate,
        ApprovalRequest,
        EventSave,
        EventUpdate,
        IncidentCreate,
        RegisterRequest,
        ResourceCreate,
    )

    managed = {"owner_id", "created_by_id", "reported_by_id", "actor_id", "approved_at", "revision"}
    for schema in (
        EventSave,
        EventUpdate,
        ResourceCreate,
        ActivityCreate,
        ActivityUpdate,
        IncidentCreate,
        RegisterRequest,
        ApprovalRequest,
        DraftUpdate,
        ClarifyDraft,
        ScenarioInput,
        ScenarioRun,
    ):
        assert not (set(schema.model_fields) & managed), schema.__name__
    owner_id = client.get("/api/v1/auth/me", headers=manager_headers).json()["id"]
    event = {
        "name": "Scoped workshop",
        "timezone": "UTC",
        "starts_at": "2027-07-01T09:00:00Z",
        "ends_at": "2027-07-01T17:00:00Z",
    }
    metadata = {"owner_id": "fixture-metadata", "created_by_id": "fixture-metadata", "version": 999}
    with independent_sessions(db_session) as isolated:
        portfolio = isolated.get("/api/v1/events", headers=manager_headers).json()
        refused = isolated.post(
            "/api/v1/events", headers=manager_headers, json={**event, "status": "LIVE"}
        )
        assert refused.status_code == 422
        assert isolated.get("/api/v1/events", headers=manager_headers).json() == portfolio
        created = isolated.post(
            "/api/v1/events", headers=manager_headers, json={**event, **metadata}
        )
        assert created.status_code == 201
        row = created.json()
        assert row["status"] == "DRAFT" and row["version"] == 1
        root = f"/api/v1/events/{row['id']}"
        before = authoritative_state(isolated, root, manager_headers)
        for body in ({"status": "LIVE"}, {"owner_id": "fixture-metadata"}, {"version": 9}):
            blocked = isolated.patch(root, headers={**manager_headers, "If-Match": "1"}, json=body)
            assert blocked.status_code == 422
            assert authoritative_state(isolated, root, manager_headers) == before
        resource = isolated.post(
            f"{root}/resources",
            headers={**manager_headers, "If-Match": "1"},
            json={
                "name": "Room A",
                "kind": "ROOM",
                "code": "A1",
                "capacity": 40,
                "event_id": "fixture-metadata",
                "id": "fixture-metadata",
            },
        )
        assert resource.status_code == 201
        activity = isolated.post(
            f"{root}/activities",
            headers={**manager_headers, "If-Match": "2"},
            json={
                "title": "Opening",
                "code": "ACT",
                "duration_minutes": 30,
                "event_id": "fixture-metadata",
                "id": "fixture-metadata",
            },
        )
        assert activity.status_code == 201
        report = isolated.post(
            f"{root}/incidents",
            headers=manager_headers,
            json={
                "raw_text": "Review the opening.",
                "status": "RESOLVED",
                "event_id": "fixture-metadata",
                "reported_by_id": "fixture-metadata",
            },
        )
        assert report.status_code == 201
        assert report.json()["status"] == "OPEN"
        assert all(
            result.json()["event_id"] == row["id"] for result in (resource, activity, report)
        )
        assert all(
            result.json()["id"] != "fixture-metadata" for result in (resource, activity, report)
        )
    with sessionmaker(bind=db_session.get_bind())() as reader:
        assert reader.get(Event, row["id"]).created_by_id == owner_id


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("name", "n" * 181),
        ("description", "d" * 4001),
        ("expected_attendance", 1_000_001),
        ("timezone", "Invalid/Zone"),
        ("starts_at", "2027-05-20T09:00:00"),
        ("status", "ARCHIVED"),
        ("display_label", "Outside the API contract"),
    ],
    ids=[
        "name",
        "description",
        "attendance",
        "timezone",
        "naive-time",
        "lifecycle",
        "unlisted-field",
    ],
)
def test_r6_005a_workspace_rejects_invalid_metadata_without_writing(
    client,
    manager_headers,
    event_id,
    field,
    value,
):
    root = f"/api/v1/events/{event_id}"

    def stored():
        return tuple(
            client.get(f"{root}/{route}", headers=manager_headers).json()
            for route in ("snapshot", "history")
        )

    before = stored()
    headers = {**manager_headers, "If-Match": str(before[0]["event"]["version"])}
    denied = client.patch(root, headers=headers, json={field: value})
    assert denied.status_code == 422
    assert denied.headers["Cache-Control"] == "no-store"
    assert denied.headers["X-Request-ID"]
    assert stored() == before


def test_r6_005a_bad_request_syntax_and_version_preserve_existing_plan(
    client,
    manager_headers,
    event_id,
):
    root = f"/api/v1/events/{event_id}"
    before = client.get(f"{root}/snapshot", headers=manager_headers).json()
    audit = client.get(f"{root}/history", headers=manager_headers).json()
    headers = {**manager_headers, "If-Match": str(before["event"]["version"])}
    assert client.patch(root, headers=headers, content=b'{"name":').status_code == 422
    assert (
        client.patch(
            root, headers={**headers, "If-Match": "text"}, json={"name": "QA workshop"}
        ).status_code
        == 400
    )
    assert (
        client.patch(root, headers=manager_headers, json={"name": "QA workshop"}).status_code == 428
    )
    assert client.get(f"{root}/snapshot", headers=manager_headers).json() == before
    assert client.get(f"{root}/history", headers=manager_headers).json() == audit
    title = "QA — סדנת תכנון של O’Neill"
    saved = client.patch(root, headers=headers, json={"name": title})
    assert saved.status_code == 200 and saved.json()["name"] == title
    assert saved.json()["version"] == before["event"]["version"] + 1
    assert len(client.get(f"{root}/history", headers=manager_headers).json()) == len(audit) + 1


@pytest.mark.parametrize(
    "same_owner", [True, False], ids=["another-owned-event", "another-account"]
)
def test_r6_004b_child_references_are_scoped_to_the_parent_event(
    client,
    manager_headers,
    db_session,
    monkeypatch,
    same_owner,
):
    # Use the runtime dependency, including its rollback after a rejected request.
    engine = db_session.get_bind()
    monkeypatch.setattr(
        database,
        "SessionLocal",
        sessionmaker(
            bind=engine,
            autoflush=False,
            expire_on_commit=False,
        ),
    )
    monkeypatch.delitem(main.app.dependency_overrides, get_db)
    root, _, snapshot, projector = equipment_event(client, manager_headers)
    other = manager_headers if same_owner else register(client, "qa6-other-parent@example.com")
    sibling, _, other_snapshot, foreign_projector = equipment_event(client, other)
    before, other_before = snapshot(), other_snapshot()
    own = before["activities"][0]
    foreign = other_before["activities"][0]

    def committed_assignments():
        # A new physical read-only connection sees only committed rows.
        if engine.dialect.name == "postgresql":
            with engine.connect() as reader, reader.begin():
                reader.execute(text("SET TRANSACTION READ ONLY"))
                return reader.execute(text(
                    "SELECT id, activity_id, resource_id, units, role, required_capability "
                    "FROM assignments WHERE activity_id IN (:own, :foreign) ORDER BY id"
                ), {"own": own["id"], "foreign": foreign["id"]}).fetchall()
        uri = Path(engine.url.database).resolve(strict=True).as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True)) as reader:
            return reader.execute(
                "SELECT id, activity_id, resource_id, units, role, required_capability "
                "FROM assignments WHERE activity_id IN (?, ?) ORDER BY id",
                (own["id"], foreign["id"]),
            ).fetchall()

    assignments = committed_assignments()
    assert {(row[1], row[2]) for row in assignments} == {
        (own["id"], projector),
        (foreign["id"], foreign_projector),
    }
    foreign_room = next(row for row in other_before["resources"] if row["kind"] == "ROOM")
    reported = client.post(
        f"{sibling}/incidents",
        headers=other,
        json={"raw_text": "Independent room availability report."},
    )
    assert reported.status_code == 201
    foreign_incident = reported.json()["id"]
    write_headers = {**manager_headers, "If-Match": str(before["event"]["version"])}
    foreign_label = "Confidential sibling room marking"
    room_body = {
        "kind": "ROOM",
        "code": foreign_room["code"],
        "name": foreign_label,
        "capacity": 100,
    }
    audit = client.get(f"{root}/history", headers=manager_headers).json()
    other_audit = client.get(f"{sibling}/history", headers=other).json()

    def no_provider(*_args, **_kwargs):
        pytest.fail("An unrelated event reference reached the provider")

    monkeypatch.setattr("app.api.incidents.orchestrator", no_provider)
    for method, url, payload, status in (
        ("PATCH", f"{root}/activities/{foreign['id']}", {"title": "Updated title"}, 404),
        ("DELETE", f"{root}/activities/{foreign['id']}", None, 404),
        ("PATCH", f"{root}/resources/{foreign_room['id']}", room_body, 404),
        ("DELETE", f"{root}/resources/{foreign_room['id']}", None, 404),
        ("PATCH", f"{root}/activities/{own['id']}", {"room_id": foreign_room["id"]}, 422),
        (
            "PATCH",
            f"{root}/activities/{own['id']}",
            {"assignments": [{"resource_id": foreign_projector, "units": 1}]},
            422,
        ),
        (
            "PATCH",
            f"{root}/planning-rules",
            {
                "dependencies": [
                    {
                        "predecessor_id": foreign["id"],
                        "successor_id": own["id"],
                        "minimum_gap_minutes": 0,
                    }
                ]
            },
            422,
        ),
        (
            "POST",
            f"{root}/incidents",
            {"raw_text": "Review the session.", "activity_id": foreign["id"]},
            422,
        ),
        ("POST", f"{root}/resources/{projector}/outages/{foreign_incident}/restore", None, 404),
    ):
        blocked = client.request(method, url, headers=write_headers, json=payload)
        assert blocked.status_code == status, blocked.text
        assert foreign_label not in blocked.text and foreign_room["id"] not in blocked.text
        assert committed_assignments() == assignments, (method, url)
    if not same_owner:
        for action in ("analyze", "interpret", "generate", "cancel"):
            blocked = client.post(
                f"/api/v1/incidents/{foreign_incident}/{action}", headers=manager_headers
            )
            assert blocked.status_code == 404
    assert snapshot() == before and other_snapshot() == other_before
    assert client.get(f"{root}/history", headers=manager_headers).json() == audit
    assert client.get(f"{sibling}/history", headers=other).json() == other_audit
