"""Run against an explicitly isolated, genuine local PostgreSQL server."""

import asyncio
import os
import socket
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Barrier
from time import monotonic, sleep
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest
from alembic.config import Config
from fastapi import HTTPException
from pydantic import BaseModel, ValidationError
from sqlalchemy import create_engine, func, inspect, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.exc import TimeoutError as PoolTimeout
from sqlalchemy.orm import Session

from alembic import command
from app import config, database
from app import main as api_main
from app.ai.providers import AIProviderError, GeminiAIProvider
from app.models import (
    AIControl,
    Assignment,
    AuditEvent,
    CreationReceipt,
    Event,
    Incident,
    OperationalAttempt,
    OperationalLease,
    Proposal,
    Resource,
    User,
)
from app.scripts.seed import seed_database
from app.services.constraints import ConstraintService
from app.services.durable_admission import AdmissionDenied, DurableAdmission, ai_manager_id
from app.services.events import build_snapshot, load_event
from tests.test_qa_round3 import at, equipment_event
from tests.test_qa_round4_simulations import authoritative_state, run_scenario
from tests.test_v4_workflows import register

HEAD = "v4_assistant_conversations"
BACKEND = Path(__file__).resolve().parents[1]


def test_production_ai_is_opt_in_and_database_requires_tls():
    options = {
        "environment": "production",
        "jwt_secret": "qa-only-strong-production-check-signing-fixture",
        "database_url": "postgresql+psycopg://qa:placeholder@db.example.invalid/qa",
        "cors_origins": ["https://workspace.example.invalid"],
        "ai_provider": "gemini",
        "enable_demo_seed": False,
    }
    assert config.Settings(_env_file=None, **options).ai_dispatch_enabled is False
    assert config.Settings(_env_file=None, **options, ai_enabled=True).ai_dispatch_enabled is True
    with pytest.raises(ValidationError, match="TLS PostgreSQL"):
        config.Settings(
            _env_file=None,
            **{**options, "database_url": options["database_url"] + "?sslmode=disable"},
        )
    with pytest.raises(ValidationError, match="configured Gemini"):
        config.Settings(
            _env_file=None, **{**options, "ai_provider": "openai"}, openai_api_key="offline-qa"
        )


def test_render_runtime_secret_file_and_environment_precedence(tmp_path, monkeypatch):
    local_file = tmp_path / ".env"
    mounted_file = tmp_path / "missionflow.env"
    local_file.write_text("JWT_SECRET=local-fixture\n", encoding="utf-8")
    mounted_file.write_text(
        "JWT_SECRET=qa-only-mounted-signing-fixture-with-adequate-length\n"
        "DATABASE_URL=postgresql://qa:fixture@db.example.invalid/qa?sslmode=require\n",
        encoding="utf-8",
    )
    for variable in ("JWT_SECRET", "DATABASE_URL"):
        monkeypatch.delenv(variable, raising=False)
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("AI_PROVIDER", "gemini")
    monkeypatch.setenv("CORS_ORIGINS", "")
    settings = config.Settings(_env_file=(local_file, mounted_file))
    assert settings.jwt_secret == "qa-only-mounted-signing-fixture-with-adequate-length"
    assert settings.database_url.endswith("/qa?sslmode=require")
    monkeypatch.setenv("JWT_SECRET", "qa-only-explicit-environment-signing-fixture")
    assert config.Settings(_env_file=(local_file, mounted_file)).jwt_secret == (
        "qa-only-explicit-environment-signing-fixture"
    )
    assert config.Settings.model_config["env_file"] == (".env", "/etc/secrets/missionflow.env")


def migrate(engine, monkeypatch, revision="head"):
    settings = config.get_settings().model_copy(
        update={
            "database_url": engine.url.render_as_string(hide_password=False),
        }
    )
    monkeypatch.setattr(config, "get_settings", lambda: settings)
    command.upgrade(
        Config(str(BACKEND / "alembic.ini"), attributes={"configure_logger": False}), revision
    )


def _snapshot(engine):
    with engine.connect() as conn:
        return {
            table: conn.execute(text(f'SELECT * FROM "{table}" ORDER BY id')).all()
            for table in (
                "users",
                "events",
                "resources",
                "activities",
                "assignments",
                "activity_dependencies",
                "incidents",
                "audit_events",
            )
        }


def test_pg_fresh_and_idempotent_migration(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    migrate(engine, monkeypatch)
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT version_num FROM alembic_version")) == HEAD
        assert conn.scalar(text("SELECT current_setting('server_version_num')::int")) >= 160000
        assert conn.scalar(text("SELECT enabled FROM ai_control WHERE id='global'")) is False
        tables = set(inspect(conn).get_table_names())
        assert set(database.Base.metadata.tables).issubset(tables)
        assert inspect(conn).get_foreign_keys("activities")
        assert inspect(conn).get_indexes("operational_attempts")
        assert conn.scalar(select(func.count()).select_from(User)) == 0


def test_pg_upgrade_preserves_existing_data(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch, "v4_resource_requirements")
    with Session(engine) as session:
        event = seed_database(session)
        incident = Incident(
            event_id=event.id,
            reported_by_id=event.created_by_id,
            activity_id=event.activities[0].id,
            raw_text="Synthetic previous-schema delay.",
        )
        session.add(incident)
        session.flush()
        session.add(
            AuditEvent(
                event_id=event.id,
                incident_id=incident.id,
                actor_id=event.created_by_id,
                old_version=event.version - 1,
                new_version=event.version,
                action="QA_PREVIOUS_SCHEMA",
                diff=[],
            )
        )
        session.commit()
    before = _snapshot(engine)
    assert before["events"] and before["resources"] and before["activities"]
    assert before["incidents"] and before["audit_events"] and before["assignments"]
    migrate(engine, monkeypatch)
    assert _snapshot(engine) == before
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD


def test_pg_two_alembic_processes_serialize(postgres_test_engine):
    engine = postgres_test_engine
    env = {
        **os.environ,
        "ENVIRONMENT": "test",
        "AI_PROVIDER": "mock",
        "ENABLE_DEMO_SEED": "false",
        "DATABASE_URL": engine.url.render_as_string(hide_password=False),
    }
    processes = [
        subprocess.Popen(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=BACKEND,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        for _ in range(2)
    ]
    try:
        for p in processes:
            output, _ = p.communicate(timeout=100)
            assert p.returncode == 0, output.decode(errors="replace")[-3000:]
    finally:
        for p in processes:
            if p.poll() is None:
                p.kill()
                p.wait()
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD
        assert connection.scalar(text("SELECT count(*) FROM ai_control")) == 1


def test_pg_startup_script_never_serves_failed_migration(
    postgres_test_engine, monkeypatch, tmp_path
):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    monkeypatch.setattr(api_main, "engine", engine)
    shims = tmp_path / "shims"
    shims.mkdir()
    marker = tmp_path / "uvicorn-started"
    (shims / "alembic").write_text(
        '#!/bin/sh\nexec "$QA_PYTHON" -m alembic "$@"\n', encoding="utf-8"
    )
    (shims / "uvicorn").write_text('#!/bin/sh\nprintf started > "$QA_MARKER"\n', encoding="utf-8")
    for shim in shims.iterdir():
        shim.chmod(0o755)
    shell = Path("C:/Program Files/Git/bin/bash.exe") if os.name == "nt" else Path("/bin/sh")
    if not shell.is_file():
        pytest.skip("POSIX shell unavailable for startup script smoke")
    shim_path = shims.as_posix()
    if os.name == "nt":
        # Git Bash uses POSIX colon-separated PATH entries, so remove the drive colon.
        shim_path = f"/{shim_path[0].lower()}{shim_path[2:]}"
    env = {
        **os.environ,
        "ENVIRONMENT": "test",
        "AI_PROVIDER": "mock",
        "ENABLE_DEMO_SEED": "false",
        "DATABASE_URL": engine.url.render_as_string(hide_password=False),
        "QA_SHIMS": shim_path,
        "QA_MARKER": marker.as_posix(),
        "QA_PYTHON": Path(sys.executable).as_posix(),
    }

    def startup():
        return subprocess.run(
            [str(shell), "-c", 'export PATH="$QA_SHIMS:$PATH"; exec sh start.sh'],
            env=env,
            cwd=BACKEND,
            capture_output=True,
            timeout=45,
        )

    with engine.begin() as db:
        db.execute(text("UPDATE alembic_version SET version_num='qa_invalid_revision'"))
    assert api_main.ready().status_code == 503
    failed = startup()
    assert failed.returncode != 0 and not marker.exists()
    assert b"qa_invalid_revision" in failed.stderr
    with engine.begin() as db:
        db.execute(text("UPDATE alembic_version SET version_num=:revision"), {"revision": HEAD})
    recovered = startup()
    assert recovered.returncode == 0 and marker.read_text() == "started"
    assert api_main.ready().status_code == 200


def test_pg_utc_persistence_and_pool(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    with Session(engine) as db:
        seed_database(db)
        event = db.scalar(select(Event))
        event.starts_at = datetime.fromisoformat("2027-03-28T10:00:00+03:00")
        event.ends_at = datetime.fromisoformat("2027-03-28T12:30:00+03:00")
        event.timezone = "Asia/Jerusalem"
        db.commit()
        event_id = event.id
    with Session(engine) as db:
        event = db.get(Event, event_id)
        assert event.starts_at == datetime(2027, 3, 28, 7, tzinfo=UTC)
        assert event.ends_at - event.starts_at == timedelta(hours=2, minutes=30)
        assert event.timezone == "Asia/Jerusalem"
    assert engine.pool.size() == 5 and engine.pool.checkedin() >= 1
    with engine.connect() as connection:
        assert connection.scalar(text("SHOW statement_timeout")) == "30s"
        assert connection.scalar(text("SHOW lock_timeout")) == "10s"


def test_pg_sqlite_type_parity_dst_precision_and_constraints(postgres_test_engine, monkeypatch):
    postgres = postgres_test_engine
    migrate(postgres, monkeypatch)
    sqlite = database.build_engine("sqlite:///:memory:")
    database.Base.metadata.create_all(sqlite)
    zone = ZoneInfo("Europe/Berlin")
    first = datetime(2027, 10, 31, 2, 30, tzinfo=zone, fold=0)
    second = datetime(2027, 10, 31, 2, 30, tzinfo=zone, fold=1)
    try:
        for engine in (postgres, sqlite):
            with Session(engine) as db:
                event = seed_database(db)
                event.starts_at, event.ends_at, event.timezone = first, second, zone.key
                event.expected_attendance = None
                event.planning_rules = {"preferences": ["העדפה", "Preferred room"]}
                activity = event.activities[0]
                activity.starts_at = activity.ends_at = activity.room_id = None
                proposal = Proposal(
                    event_id=event.id,
                    base_version=event.version,
                    title="Precision QA",
                    changes=[],
                    score=0.1234567890123,
                )
                db.add(proposal)
                db.commit()
                event_id, activity_id, proposal_id = event.id, activity.id, proposal.id
            with Session(engine) as db:
                event = db.get(Event, event_id)
                assert event.starts_at.isoformat() == "2027-10-31T00:30:00+00:00"
                assert event.ends_at.isoformat() == "2027-10-31T01:30:00+00:00"
                assert event.ends_at - event.starts_at == timedelta(hours=1)
                assert event.expected_attendance is None
                assert event.planning_rules == {"preferences": ["העדפה", "Preferred room"]}
                activity = next(row for row in event.activities if row.id == activity_id)
                assert activity.starts_at is activity.ends_at is activity.room_id is None
                proposal = db.get(Proposal, proposal_id)
                assert proposal.incident_id is None and proposal.approved_at is None
                assert proposal.score == pytest.approx(0.1234567890123, abs=1e-12)
                existing = event.resources[0]
                db.add(
                    Resource(
                        event_id=event_id, code=existing.code, name="Duplicate", kind=existing.kind
                    )
                )
                with pytest.raises(IntegrityError):
                    db.commit()
                db.rollback()
                db.add(Assignment(activity_id=activity_id, resource_id=str(uuid4())))
                with pytest.raises(IntegrityError):
                    db.commit()
                db.rollback()
    finally:
        sqlite.dispose()


def test_pg_readiness_and_pool_recover(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    monkeypatch.setattr(api_main, "engine", engine)
    assert api_main.health()["status"] == "ok"
    assert api_main.ready().status_code == 503
    migrate(engine, monkeypatch)
    assert api_main.ready().status_code == 200
    with engine.begin() as connection:
        connection.execute(text("UPDATE alembic_version SET version_num='qa_incompatible'"))
    assert api_main.ready().status_code == 503
    with engine.begin() as connection:
        connection.execute(
            text("UPDATE alembic_version SET version_num=:revision"), {"revision": HEAD}
        )
    assert api_main.ready().status_code == 200
    with ExitStack() as stack:
        for _ in range(7):
            stack.enter_context(engine.connect())
        assert engine.pool.checkedout() == 7
        with pytest.raises(PoolTimeout):
            engine.connect()
    assert engine.pool.checkedout() == 0
    engine.dispose()
    with engine.connect() as connection:
        pid = connection.scalar(text("SELECT pg_backend_pid()"))
    monitor = create_engine(engine.url)
    try:
        with monitor.begin() as connection:
            assert (
                connection.scalar(text("SELECT pg_terminate_backend(:pid)"), {"pid": pid}) is True
            )
        with engine.connect() as connection:
            assert connection.scalar(text("SELECT pg_backend_pid()")) != pid
            assert connection.scalar(text("SELECT 1")) == 1
    finally:
        monitor.dispose()


def test_pg_dump_and_restore_disposable_database(
    postgres_test_engine, monkeypatch, tmp_path, record_property
):
    engine = postgres_test_engine
    tools = BACKEND / "data" / "round7-postgres" / "pgsql" / "bin"
    if not (tools / "pg_dump.exe").is_file():
        pytest.skip("Native PostgreSQL QA backup tooling is not installed")
    migrate(engine, monkeypatch)
    with Session(engine) as session:
        event = seed_database(session)
        event_id = event.id
        session.add(
            AuditEvent(
                event_id=event_id,
                actor_id=event.created_by_id,
                old_version=event.version - 1,
                new_version=event.version,
                action="QA_BACKUP",
                diff=[],
            )
        )
        session.commit()
        before_snapshot = build_snapshot(
            load_event(session, event_id), ConstraintService()
        ).model_dump(mode="json")
    before = _snapshot(engine)
    assert before["activities"] and before["assignments"]
    url = engine.url
    backup = tmp_path / "isolated-round7.dump"
    env = {**os.environ, "PGPASSWORD": url.password}
    args = ["-h", url.host, "-p", str(url.port), "-U", url.username]
    started = monotonic()
    subprocess.run(
        [str(tools / "pg_dump.exe"), *args, "-Fc", "-f", str(backup), url.database],
        env=env,
        check=True,
        capture_output=True,
        timeout=30,
    )
    record_property("dump_seconds", monotonic() - started)
    name = f"missionflow_round7_restore_{uuid4().hex}"
    admin = create_engine(url.set(database="missionflow_round7_qa"), isolation_level="AUTOCOMMIT")
    restored = None
    created = False
    try:
        with admin.connect() as connection:
            connection.execute(text(f'CREATE DATABASE "{name}"'))
            created = True
        started = monotonic()
        subprocess.run(
            [
                str(tools / "pg_restore.exe"),
                *args,
                "--exit-on-error",
                "--no-owner",
                "--no-privileges",
                "-d",
                name,
                str(backup),
            ],
            env=env,
            check=True,
            capture_output=True,
            timeout=30,
        )
        record_property("restore_seconds", monotonic() - started)
        restored = database.build_engine(
            url.set(database=name).render_as_string(hide_password=False)
        )
        assert _snapshot(restored) == before
        with Session(restored) as session:
            assert (
                build_snapshot(load_event(session, event_id), ConstraintService()).model_dump(
                    mode="json"
                )
                == before_snapshot
            )
        with restored.connect() as connection:
            assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD
    finally:
        if restored is not None:
            restored.dispose()
        if created:
            with admin.connect() as connection:
                connection.execute(text(f'DROP DATABASE "{name}" WITH (FORCE)'))
        admin.dispose()


def make_admission(engine, **overrides):
    settings = config.Settings(_env_file=None, environment="test", ai_provider="mock").model_copy(
        update={
            "ai_requests_per_minute": 2,
            "ai_input_tokens_per_minute": 100,
            "ai_requests_per_day": 6,
            "ai_requests_per_manager_per_day": 3,
            **overrides,
        }
    )
    return DurableAdmission(engine, settings)


def test_pg_atomic_shared_budget_and_restart(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    barrier = Barrier(5)

    def charge(actor):
        admission = make_admission(engine)
        barrier.wait(timeout=10)
        try:
            admission.consume_ai(actor, 40)
            return "accepted"
        except AdmissionDenied as exc:
            assert exc.code == "AI_RATE_LIMIT" and exc.retry_after > 0
            return exc.code

    with ThreadPoolExecutor(max_workers=5) as executor:
        outcomes = list(executor.map(charge, [f"manager-{i}" for i in range(5)]))
    assert outcomes.count("accepted") == 2
    with pytest.raises(AdmissionDenied, match="per-minute"):
        make_admission(engine).consume_ai("fresh-manager", 1)
    with Session(engine) as session:
        assert session.scalar(select(func.sum(OperationalAttempt.units))) == 80
        session.execute(
            update(OperationalAttempt).values(
                occurred_at=func.clock_timestamp() - text("interval '61 seconds'")
            )
        )
        session.commit()
    resumed = make_admission(engine)
    resumed.consume_ai("fresh-manager", 100)
    with pytest.raises(AdmissionDenied, match="per-minute"):
        resumed.consume_ai("another-manager", 1)


def test_pg_two_process_provider_reservations_share_one_budget(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    env = {
        **os.environ,
        "ENVIRONMENT": "test",
        "AI_PROVIDER": "mock",
        "ENABLE_DEMO_SEED": "false",
        "DATABASE_URL": engine.url.render_as_string(hide_password=False),
        "AI_REQUESTS_PER_MINUTE": "1",
    }
    script = """
from app.config import get_settings
from app.database import engine
from app.services.durable_admission import DurableAdmission, AdmissionDenied
try:
    DurableAdmission(engine, get_settings()).consume_ai('qa-process', 10)
    print('accepted')
except AdmissionDenied as exc:
    print(exc.code)
"""
    processes = [
        subprocess.Popen(
            [sys.executable, "-c", script],
            cwd=BACKEND,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        for _ in range(2)
    ]
    outcomes = []
    try:
        for process in processes:
            output, _ = process.communicate(timeout=30)
            assert process.returncode == 0
            outcomes.append(output.decode().strip())
    finally:
        for process in processes:
            if process.poll() is None:
                process.kill()
                process.wait()
    assert sorted(outcomes) == ["AI_RATE_LIMIT", "accepted"]
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(OperationalAttempt)) == 1


def test_pg_cross_process_workflow_claim_release(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    env = {
        **os.environ,
        "ENVIRONMENT": "test",
        "AI_PROVIDER": "mock",
        "ENABLE_DEMO_SEED": "false",
        "AI_MAX_CONCURRENT_WORKFLOWS": "1",
        "DATABASE_URL": engine.url.render_as_string(hide_password=False),
    }
    script = """
from fastapi import HTTPException
from app.config import get_settings
from app.database import engine
from app.services.durable_admission import DurableAdmission
gate = DurableAdmission(engine, get_settings())
for actor in ('same-manager', 'another-manager'):
    try:
        with gate.claim(actor):
            print('accepted')
    except HTTPException as exc:
        print(exc.detail['code'])
"""

    def run_child():
        result = subprocess.run(
            [sys.executable, "-c", script],
            cwd=BACKEND,
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
            check=True,
        )
        return result.stdout.splitlines()

    with make_admission(engine, ai_max_concurrent_workflows=1).claim("same-manager"):
        assert run_child() == ["AI_WORKFLOW_BUSY", "AI_WORKFLOW_BUSY"]
    assert run_child() == ["accepted", "accepted"]
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(OperationalLease)) == 0


def test_pg_pacific_day_boundary_preserves_rolling_limit(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    admission = make_admission(engine, ai_requests_per_minute=1, ai_requests_per_day=1)
    actual_transaction = admission._transaction
    current = datetime(2027, 3, 14, 23, 59, 45, tzinfo=ZoneInfo("America/Los_Angeles")).astimezone(
        UTC
    )

    @contextmanager
    def controlled_time(lock):
        with actual_transaction(lock) as (db, _):
            yield db, current

    monkeypatch.setattr(admission, "_transaction", controlled_time)
    admission.consume_ai("manager", 10)
    with pytest.raises(AdmissionDenied) as denied:
        admission.consume_ai("manager", 10)
    assert denied.value.code == "AI_QUOTA" and denied.value.retry_after == 15
    current += timedelta(seconds=30)
    with pytest.raises(AdmissionDenied) as denied:
        admission.consume_ai("manager", 10)
    assert denied.value.code == "AI_RATE_LIMIT" and denied.value.retry_after == 30
    current += timedelta(seconds=31)
    admission.consume_ai("manager", 10)
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(OperationalAttempt)) == 1


@contextmanager
def isolated_api_process(engine, tmp_path, label):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    env = {
        **os.environ,
        "ENVIRONMENT": "test",
        "AI_PROVIDER": "mock",
        "AI_ENABLED": "true",
        "ENABLE_DEMO_SEED": "false",
        "AUTH_LOGIN_LIMITS": "[2,20,40]",
        "AUTH_ATTEMPT_WINDOW_SECONDS": "120",
        "DATABASE_URL": engine.url.render_as_string(hide_password=False),
    }
    with (tmp_path / f"{label}.log").open("w", encoding="utf-8") as log:
        process = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--no-proxy-headers",
                "--no-access-log",
            ],
            cwd=BACKEND,
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        try:
            with httpx.Client(
                base_url=f"http://127.0.0.1:{port}", timeout=45, trust_env=False
            ) as client:
                deadline = monotonic() + 30
                while monotonic() < deadline:
                    assert process.poll() is None, "Isolated API stopped before readiness"
                    try:
                        if client.get("/ready", timeout=1).status_code == 200:
                            break
                    except httpx.RequestError:
                        pass
                    sleep(0.2)
                else:
                    pytest.fail("Isolated API did not become ready")
                yield client
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)


def test_pg_real_api_restart_preserves_schedule_auth_and_simulation(
    postgres_test_engine, monkeypatch, tmp_path
):
    from app.ai.contracts import IncidentFacts, Unavailability

    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    identity = "qa-restart-manager@example.com"
    missing = {"email": "missing-restart@example.com", "password": "TestPassword2027!"}
    forged = {"X-Forwarded-For": "192.0.2.100"}
    with isolated_api_process(engine, tmp_path, "before-restart") as first:
        headers = register(first, identity)
        root, _, snapshot, projector = equipment_event(first, headers)
        version = snapshot()["event"]["version"]
        updated = first.patch(
            f"{root}/planning-rules",
            headers={**headers, "If-Match": str(version)},
            json={"preferences": ["Use portable projector stock"]},
        )
        assert updated.status_code == 200, updated.text
        version = snapshot()["event"]["version"]
        incident = first.post(
            f"{root}/incidents", headers=headers, json={"raw_text": "Synthetic projector outage."}
        )
        assert incident.status_code == 201, incident.text
        path = f"/api/v1/incidents/{incident.json()['id']}"
        assert first.post(f"{path}/interpret", headers=headers).status_code == 200
        outage = Unavailability(
            resource_id=projector,
            unavailable_quantity=1,
            starts_at=at("10:30"),
            ends_at=at("13:00"),
        )
        facts = IncidentFacts(type="EQUIPMENT_UNAVAILABLE", unavailability=outage)
        confirmed = first.post(
            f"{path}/confirm",
            headers=headers,
            json={"base_version": version, "facts": facts.model_dump(mode="json")},
        )
        assert confirmed.status_code == 200, confirmed.text
        generated = first.post(f"{path}/generate", headers=headers)
        assert generated.status_code == 200, generated.text
        proposal = generated.json()["proposals"][0]
        approved = first.post(
            f"/api/v1/proposals/{proposal['id']}/approve",
            headers=headers,
            json={"base_version": version},
        )
        assert approved.status_code == 200, approved.text
        before = authoritative_state(first, root, headers)
        assert before[1]["snapshot"]["validation"]["feasible"]
        assert before[1]["snapshot"]["planning_rules"]["preferences"]
        assert any(
            resource["outages"]
            for resource in before[1]["snapshot"]["resources"]
            if resource["id"] == projector
        )
        simulation = run_scenario(
            first,
            root,
            headers,
            snapshot()["event"]["version"],
            {
                "unavailability": [
                    {
                        "resource_id": projector,
                        "unavailable_quantity": 1,
                        "starts_at": at("14:00"),
                        "ends_at": at("15:00"),
                    }
                ]
            },
        )
        assert simulation.status_code == 200, simulation.text
        assert authoritative_state(first, root, headers) == before
        for _ in range(2):
            assert first.post("/api/v1/auth/login", headers=forged, json=missing).status_code == 401
    with isolated_api_process(engine, tmp_path, "after-restart") as second:
        assert authoritative_state(second, root, headers) == before
        blocked = second.post(
            "/api/v1/auth/login", headers={"X-Forwarded-For": "192.0.2.101"}, json=missing
        )
        assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) > 0
        other = register(second, "independent-restart@example.com")
        assert second.get(f"{root}/snapshot", headers=other).status_code == 404
        valid = second.post(
            "/api/v1/auth/login", json={"email": identity, "password": "TestPassword2027!"}
        )
        assert valid.status_code == 200
        assert (
            authoritative_state(
                second, root, {"Authorization": f"Bearer {valid.json()['access_token']}"}
            )
            == before
        )
        manual = second.patch(
            f"{root}/planning-rules",
            headers={**headers, "If-Match": str(before[1]["snapshot"]["event"]["version"])},
            json={"preferences": ["Manual edit remains available"]},
        )
        assert manual.status_code == 200, manual.text
    with Session(engine) as db:
        attempts = db.scalars(
            select(OperationalAttempt).where(OperationalAttempt.scope == "login")
        ).all()
        assert len(attempts) == 3 and len({row.client for row in attempts}) == 1
        assert all("@" not in row.actor for row in attempts)


def test_pg_concurrent_idempotent_creation_commits_one_object(
    postgres_test_engine, monkeypatch, tmp_path
):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    with isolated_api_process(engine, tmp_path, "concurrent-create") as client:
        headers = register(client, "concurrent-creation@example.com")
        headers["Idempotency-Key"] = "same-create"

        def submit_twice(path, body):
            ready = Barrier(2, timeout=10)

            def submit(_):
                ready.wait()
                return client.post(path, json=body, headers=headers)

            with ThreadPoolExecutor(max_workers=2) as pool:
                first, second = pool.map(submit, (0, 1))
            assert first.status_code == second.status_code == 201, (first.text, second.text)
            assert first.json()["id"] == second.json()["id"]
            return first.json()["id"]

        event_id = submit_twice(
            "/api/v1/events",
            {"name": "Concurrent create", "starts_at": at("09:00"), "ends_at": at("17:00")},
        )
        root = f"/api/v1/events/{event_id}"
        incident_id = submit_twice(
            f"{root}/incidents", {"raw_text": "Synthetic repeated incident."}
        )
        conflict = client.post(
            f"{root}/incidents", headers=headers, json={"raw_text": "Different incident."}
        )
        assert (
            conflict.status_code == 409
            and conflict.json()["detail"]["code"] == "IDEMPOTENCY_CONFLICT"
        )
        assert len(client.get("/api/v1/events", headers=headers).json()) == 1
        assert len(client.get(f"{root}/history", headers=headers).json()) == 1
        assert [item["id"] for item in client.get(f"{root}/incidents", headers=headers).json()] == [
            incident_id
        ]
    with Session(engine) as db:
        receipts = db.scalars(select(CreationReceipt)).all()
        assert {receipt.object_id for receipt in receipts} == {event_id, incident_id}


def test_pg_global_and_manager_daily_limits_and_persisted_switch(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    # Production control semantics on isolated native PG, not a cloud connection.
    settings = config.Settings(_env_file=None, environment="test", ai_provider="mock").model_copy(
        update={
            "environment": "production",
            "ai_enabled": True,
            "ai_requests_per_minute": 10,
            "ai_requests_per_day": 3,
            "ai_requests_per_manager_per_day": 2,
        }
    )
    gate = DurableAdmission(engine, settings)
    with pytest.raises(AdmissionDenied, match="temporarily disabled"):
        gate.consume_ai("a", 10)
    gate.set_ai_enabled(True)
    gate.consume_ai("a", 10)
    gate.consume_ai("a", 10)
    with pytest.raises(AdmissionDenied) as error:
        DurableAdmission(engine, settings).consume_ai("a", 10)
    assert error.value.code == "AI_QUOTA"
    gate.consume_ai("b", 10)
    with pytest.raises(AdmissionDenied) as error:
        DurableAdmission(engine, settings).consume_ai("new-account", 10)
    assert error.value.code == "AI_QUOTA"
    gate.set_ai_enabled(False)
    with pytest.raises(AdmissionDenied, match="temporarily disabled"):
        DurableAdmission(engine, settings).consume_ai("b", 10)
    with Session(engine) as session:
        assert session.get(AIControl, "global").enabled is False
        assert session.scalar(select(func.count()).select_from(OperationalAttempt)) == 3


def test_pg_shared_workflow_and_auth_leases(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    first = make_admission(
        engine,
        ai_max_concurrent_workflows=1,
        auth_max_concurrent_hashes=1,
        auth_login_limits=(1, 5, 10),
    )
    second = DurableAdmission(engine, first.settings)
    with first.claim("manager"):
        for actor in ("manager", "other-manager"):
            with pytest.raises(HTTPException) as error, second.claim(actor):
                pytest.fail("Overlapping workflow claim was admitted")
            assert error.value.status_code == 429
    with second.claim("other-manager"):
        pass
    with first.admit("login", "same@example.invalid", "client-one"):
        with (
            pytest.raises(HTTPException) as error,
            second.admit("login", "other@example.invalid", "client-two"),
        ):
            pytest.fail("Overlapping password hash was admitted")
        assert error.value.status_code == 429
    with (
        pytest.raises(HTTPException) as error,
        second.admit("login", "same@example.invalid", "different-client"),
    ):
        pytest.fail("Restart reset account admission")
    assert error.value.status_code == 429
    with second.admit("login", "different@example.invalid", "different-client"):
        pass
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(OperationalLease)) == 0
        attempts = list(session.scalars(select(OperationalAttempt)))
        assert len(attempts) == 2 and all("@" not in row.actor for row in attempts)


def test_pg_crashed_lease_expires_without_resetting_charge(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    admission = make_admission(engine)
    claim = admission.claim("manager")
    claim.__enter__()
    try:
        admission.consume_ai("manager", 40)
        with Session(engine) as db:
            db.execute(
                update(OperationalLease).values(
                    expires_at=func.clock_timestamp() - text("interval '1 second'")
                )
            )
            db.commit()
        with make_admission(engine).claim("manager"):
            assert True
        with Session(engine) as db:
            assert db.scalar(select(func.count()).select_from(OperationalAttempt)) == 1
    finally:
        claim.__exit__(None, None, None)


class SmallOutput(BaseModel):
    text: str


def test_provider_never_falls_back_when_postgres_engine_is_unavailable(monkeypatch):
    settings = config.Settings(
        _env_file=None,
        environment="test",
        ai_provider="gemini",
        gemini_api_key="offline-only-key",
        database_url="postgresql+psycopg://qa:isolated-db-canary@invalid.test/qa",
    )
    provider = GeminiAIProvider(settings)

    async def forbidden_dispatch(*args):
        pytest.fail("A provider dispatch bypassed durable admission")

    monkeypatch.setattr(provider, "_generate", forbidden_dispatch)
    token = ai_manager_id.set("qa-manager")
    try:
        with pytest.raises(AIProviderError) as error:
            asyncio.run(provider.run("test", "test", {}, SmallOutput))
        assert error.value.code == "ADMISSION_UNAVAILABLE"
        assert "isolated-db-canary" not in str(error.value)
    finally:
        ai_manager_id.reset(token)


def test_pg_actual_provider_reserves_before_dispatch(postgres_test_engine, monkeypatch):
    engine = postgres_test_engine
    migrate(engine, monkeypatch)
    monkeypatch.setattr(database, "engine", engine)
    settings = config.Settings(
        _env_file=None,
        environment="test",
        ai_provider="gemini",
        gemini_api_key="offline-test-only",
        database_url=engine.url.render_as_string(hide_password=False),
        ai_requests_per_minute=1,
    )
    provider = GeminiAIProvider(settings)
    dispatches = []

    async def fake_generate(instruction, prompt, schema, timeout):
        with Session(engine) as db:
            assert db.scalar(select(func.count()).select_from(OperationalAttempt)) == 1
        dispatches.append(1)
        return SmallOutput(text="verified"), {}

    monkeypatch.setattr(provider, "_generate", fake_generate)
    token = ai_manager_id.set("manager")
    try:
        assert asyncio.run(provider.run("test", "test", {}, SmallOutput)).text == "verified"
        with pytest.raises(AIProviderError) as error:
            asyncio.run(provider.run("test", "test", {}, SmallOutput))
        assert error.value.code == "AI_RATE_LIMIT" and len(dispatches) == 1
    finally:
        ai_manager_id.reset(token)
