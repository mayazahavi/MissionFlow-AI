import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from threading import Barrier
from zoneinfo import ZoneInfo

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.ai.providers import AIProviderError, UsageBudget
from app.body_limit import RequestBodyLimit
from app.config import get_settings


def test_r6_005c_body_limit_counts_bytes_for_buffered_and_streamed_requests():
    app = FastAPI()
    app.add_middleware(RequestBodyLimit, maximum=24)
    sizes = []

    @app.post("/fixture")
    def consume(payload: dict):
        sizes.append(len(payload["text"]))
        return {"accepted": True}

    with TestClient(app) as client:
        prefix, suffix = b'{"text":"', b'"}'
        sample = "שלוםשלום".encode()[:12] + b"a"
        body = prefix + sample + suffix
        assert len(body) == 24
        accepted = client.post(
            "/fixture", content=body, headers={"Content-Type": "application/json"}
        )
        assert accepted.status_code == 200
        rejected = client.post(
            "/fixture", content=body + b" ", headers={"Content-Type": "application/json"}
        )
        assert rejected.status_code == 413
        assert rejected.json()["detail"]["code"] == "REQUEST_TOO_LARGE"
        streamed = client.post(
            "/fixture",
            content=iter((body[:12], body[12:], b" ")),
            headers={"Content-Type": "application/json"},
        )
        assert streamed.status_code == 413
        assert len(sizes) == 1


def test_r6_005c_008c_api_rejects_oversized_input_before_mutating_event(
    client, manager_headers, event_id
):
    path = f"/api/v1/events/{event_id}"
    before = client.get(f"{path}/snapshot", headers=manager_headers).json()
    history = client.get(f"{path}/history", headers=manager_headers).json()
    headers = {
        **manager_headers,
        "If-Match": str(before["event"]["version"]),
        "Content-Type": "application/json",
    }
    payload = b'{"description":"' + b"x" * get_settings().api_max_body_bytes + b'"}'
    result = client.patch(path, content=payload, headers=headers)
    assert result.status_code == 413
    assert result.json()["detail"]["code"] == "REQUEST_TOO_LARGE"
    assert result.headers["Cache-Control"] == "no-store"
    assert result.headers["X-Content-Type-Options"] == "nosniff"
    assert result.json()["detail"]["request_id"] == result.headers["X-Request-ID"]
    assert client.get(f"{path}/snapshot", headers=manager_headers).json() == before
    assert client.get(f"{path}/history", headers=manager_headers).json() == history


def test_r6_008a_budget_counts_requests_input_rolling_expiry_and_pacific_day():
    tick = [0.0]
    local = [datetime(2026, 12, 15, 23, 57, tzinfo=ZoneInfo("America/Los_Angeles"))]
    budget = UsageBudget(3, 100, 5, clock=lambda: tick[0], pacific_clock=lambda: local[0])
    budget.consume(35)
    budget.consume(35)
    budget.consume(30)
    with pytest.raises(AIProviderError) as blocked:
        budget.consume(1)
    assert (blocked.value.code, blocked.value.retry_after) == ("AI_RATE_LIMIT", 60)
    tick[0] = 59.9
    with pytest.raises(AIProviderError) as blocked:
        budget.consume(0)
    assert blocked.value.retry_after == 1
    tick[0] = 60
    budget.consume(100)
    with pytest.raises(AIProviderError) as blocked:
        budget.consume(1)
    assert blocked.value.code == "AI_RATE_LIMIT"
    budget.consume(0)
    with pytest.raises(AIProviderError) as blocked:
        budget.consume(0)
    assert blocked.value.code == "AI_QUOTA"
    assert blocked.value.retry_after == 180
    local[0] += timedelta(minutes=3)
    tick[0] += 180
    budget.consume(100)
    assert budget.daily_count == 1
    assert len(budget.calls) == 1
    with pytest.raises(AIProviderError) as too_large:
        budget.consume(101)
    assert too_large.value.code == "AI_INPUT_LIMIT"
    with pytest.raises(ValueError):
        budget.consume(-1)
    assert budget.daily_count == 1


def test_r6_008b_parallel_budget_cannot_allocate_more_than_configured():
    budget = UsageBudget(3, 100, 5, clock=lambda: 12)
    ready = Barrier(8)

    def attempt():
        ready.wait(timeout=10)
        try:
            budget.consume(30)
        except AIProviderError as rejected:
            assert rejected.code == "AI_RATE_LIMIT"
            return False
        return True

    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = [executor.submit(attempt) for _ in range(8)]
        assert sum(future.result(timeout=12) for future in futures) == 3
    assert budget.daily_count == len(budget.calls) == 3


async def test_r6_008b_015c_whole_workflow_slots_release_at_provider_boundary(
    tmp_path, monkeypatch
):
    from sqlalchemy.orm import Session

    from app.ai.agents import EventSetupAgent
    from app.ai.contracts import DraftContent
    from app.database import Base, build_engine, get_db
    from app.main import app
    from app.models import User, UserRole
    from app.security import create_access_token

    engine = build_engine(f"sqlite:///{tmp_path / 'round6-ai-admission.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        managers = [
            User(
                email=f"slot-{index}@example.com",
                full_name=f"Slot {index}",
                password_hash="unused-in-bearer-test",
                role=UserRole.MANAGER,
            )
            for index in range(7)
        ]
        db.add_all(managers)
        db.commit()
        headers = [
            {
                "Authorization": "Bearer "
                + create_access_token(
                    subject=manager.id,
                    role="MANAGER",
                    settings=get_settings(),
                )
            }
            for manager in managers
        ]

    def db_session():
        with Session(engine) as db:
            yield db

    entered = asyncio.Event()
    release = asyncio.Event()
    cancellation_entered = asyncio.Event()
    calls = 0

    async def controlled_setup(self, brief, *_):
        nonlocal calls
        calls += 1
        if calls == 5:
            entered.set()
        if brief == "Controlled timeout":
            raise AIProviderError("AI_TIMEOUT", "Controlled provider timeout.")
        if brief == "Controlled cancellation":
            cancellation_entered.set()
            await asyncio.Future()
        await release.wait()
        return DraftContent(name="Synthetic workshop")

    path = "/api/v1/event-drafts/interpret"
    monkeypatch.setitem(app.dependency_overrides, get_db, db_session)
    monkeypatch.setattr(EventSetupAgent, "run", controlled_setup)
    try:
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://qa6.local"
            ) as client,
        ):
            async with asyncio.TaskGroup() as group:
                active = [
                    group.create_task(
                        client.post(path, headers=owner, json={"text": "Wait for test release"})
                    )
                    for owner in headers[:5]
                ]
                await asyncio.wait_for(entered.wait(), 15)
                try:
                    for owner in (headers[0], headers[5]):
                        busy = await client.post(
                            path, headers=owner, json={"text": "Additional workflow"}
                        )
                        assert busy.status_code == 429
                        assert busy.headers["Retry-After"] == "2"
                        assert busy.json()["detail"]["code"] == "AI_WORKFLOW_BUSY"
                    assert calls == 5
                    manual = await asyncio.wait_for(
                        client.post(
                            "/api/v1/events",
                            headers=headers[6],
                            json={
                                "name": "Independent manual event",
                                "timezone": "UTC",
                                "starts_at": "2027-05-20T09:00:00Z",
                                "ends_at": "2027-05-20T17:00:00Z",
                            },
                        ),
                        5,
                    )
                    assert manual.status_code == 201
                    assert (await client.get("/health")).json()["status"] == "ok"
                finally:
                    release.set()
            assert all(job.result().status_code == 200 for job in active)
            timed_out = await client.post(
                path, headers=headers[0], json={"text": "Controlled timeout"}
            )
            assert (
                timed_out.status_code == 504 and timed_out.json()["detail"]["code"] == "AI_TIMEOUT"
            )
            cancel = asyncio.create_task(
                client.post(path, headers=headers[0], json={"text": "Controlled cancellation"})
            )
            await asyncio.wait_for(cancellation_entered.wait(), 10)
            cancel.cancel()
            with pytest.raises(asyncio.CancelledError):
                await cancel
            recovered = await client.post(
                path, headers=headers[0], json={"text": "Retry after release"}
            )
            assert recovered.status_code == 200
    finally:
        engine.dispose()
