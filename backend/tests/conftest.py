from __future__ import annotations

import os
from collections.abc import Generator
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

os.environ.update(
    ENVIRONMENT="test",
    AI_PROVIDER="mock",
    ENABLE_DEMO_SEED="false",
    DATABASE_URL="sqlite:///:memory:",
    JWT_SECRET="missionflow-disposable-pytest-signing-key-for-isolated-contracts-only",
    CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173",
)

from app.database import Base, build_engine, get_db  # noqa: E402
from app.main import app
from app.scripts.seed import seed_database


@pytest.fixture
def postgres_test_engine():
    """Create a fresh database reachable only through the explicit QA endpoint."""
    supplied = os.environ.get("MISSIONFLOW_QA_POSTGRES_URL")
    if not supplied:
        pytest.skip("Explicit isolated PostgreSQL fixture not configured")
    url = make_url(supplied)
    if (
        url.drivername != "postgresql+psycopg"
        or url.host != "127.0.0.1"
        or url.port != 55497
        or url.database != "missionflow_round7_qa"
        or url.username != "round7_test_admin"
        or url.query
    ):
        pytest.fail("Unsafe PostgreSQL QA URL: dedicated loopback test identity required")
    name = f"missionflow_round7_case_{uuid4().hex}"
    admin = create_engine(url, isolation_level="AUTOCOMMIT", pool_pre_ping=True)
    db = None
    created = False
    try:
        with admin.connect() as connection:
            assert connection.scalar(text("SELECT current_database()")) == "missionflow_round7_qa"
            # The name is generated locally and contains only letters, digits and underscores.
            connection.execute(text(f'CREATE DATABASE "{name}"'))
            created = True
        db = build_engine(url.set(database=name).render_as_string(hide_password=False))
        with db.connect() as connection:
            assert connection.scalar(text("SELECT current_database()")) == name
        yield db
    finally:
        if db is not None:
            db.dispose()
        if created:
            with admin.connect() as connection:
                connection.execute(text(f'DROP DATABASE "{name}" WITH (FORCE)'))
        admin.dispose()


@pytest.fixture
def db_session(tmp_path: Path, request) -> Generator[Session, None, None]:
    database_path = tmp_path / "missionflow-test.db"
    postgres = bool(os.environ.get("MISSIONFLOW_QA_POSTGRES_URL"))
    engine = (
        request.getfixturevalue("postgres_test_engine")
        if postgres else build_engine(f"sqlite:///{database_path}")
    )
    Base.metadata.create_all(engine)
    testing_session = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    with testing_session() as session:
        seed_database(session)
        yield session
    if not postgres:
        engine.dispose()


@pytest.fixture
def client(db_session: Session) -> Generator[TestClient, None, None]:
    def override_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def manager_headers(client: TestClient) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/login",
        json={"email": "manager@missionflow.ai", "password": "MissionFlowDemo!"},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


@pytest.fixture
def viewer_headers(client: TestClient) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/login",
        json={"email": "viewer@missionflow.ai", "password": "MissionFlowView!"},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


@pytest.fixture
def event_id(client: TestClient, manager_headers: dict[str, str]) -> str:
    response = client.get("/api/v1/events", headers=manager_headers)
    assert response.status_code == 200
    return response.json()[0]["id"]


def create_and_analyze_incident(
    client: TestClient, headers: dict[str, str], event_id: str
) -> tuple[dict[str, object], dict[str, object]]:
    incident = client.post(
        f"/api/v1/events/{event_id}/incidents",
        headers=headers,
        json={
            "raw_text": (
                "The opening keynote speaker will arrive 30 minutes late. "
                "The expert panel must remain on time."
            )
        },
    )
    assert incident.status_code == 201, incident.text
    return resolve_report(client, headers, incident.json()["id"])


def resolve_report(client: TestClient, headers: dict[str, str], incident_id: str):
    root = f"/api/v1/incidents/{incident_id}"
    early = client.post(f"{root}/generate", headers=headers)
    assert early.status_code == 409
    analyzed = client.post(f"{root}/interpret", headers=headers)
    assert analyzed.status_code == 200, analyzed.text
    incident = analyzed.json()["incident"]
    assert incident["status"] == "REVIEW_REQUIRED", incident
    assert analyzed.json()["proposals"] == []
    assert client.get(f"{root}/proposals", headers=headers).json() == []
    confirmed = client.post(
        f"{root}/confirm",
        headers=headers,
        json={
            "base_version": incident["interpretation_version"],
            "facts": incident["interpretation"],
        },
    )
    assert confirmed.status_code == 200, confirmed.text
    generated = client.post(f"{root}/generate", headers=headers)
    assert generated.status_code == 200, generated.text
    proposals = generated.json()["proposals"]
    assert proposals, generated.text
    return generated.json()["incident"], proposals[0]
