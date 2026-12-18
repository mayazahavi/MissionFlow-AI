import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from time import monotonic
from zoneinfo import ZoneInfo

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.ai import providers
from app.ai.contracts import (
    DraftContent,
    IncidentExtraction,
    LogisticsStrategies,
    PlanningIntent,
    ScenarioExtraction,
)
from app.ai.providers import AIProviderError, GeminiAIProvider, UsageBudget
from app.api import planning
from app.config import Settings
from app.models import AIExecution
from app.schemas import ImpactNarrative
from tests.test_operational_continuity import make_event
from tests.test_qa_round3 import equipment_event
from tests.test_qa_round4_simulations import authoritative_state
from tests.test_qa_round5_screens import independent_sessions
from tests.test_v4_workflows import register

ROLE_CONTRACTS = [
    ("event_setup", DraftContent),
    ("planning", PlanningIntent),
    ("logistics", LogisticsStrategies),
    ("incident_analyst", IncidentExtraction),
    ("scenario", ScenarioExtraction),
    ("impact_narrator", ImpactNarrative),
]


def test_r6_006a_019a_scoped_workflow_provider_context_and_persisted_correlations(
    client,
    db_session,
    manager_headers,
    monkeypatch,
    caplog,
    record_property,
):
    # A transport-only substitute exercises the actual Gemini encoder, validator and ledger.
    # Every test credential and record is synthetic; HTTPX never opens a network connection.
    from app import database, main

    other = register(client, "qa6-context-other@example.com")
    root, event_id, _, projector = equipment_event(client, manager_headers)
    other_root, other_id, _, other_projector = equipment_event(client, other)
    schedule_root, _, _, _ = make_event(client, manager_headers)
    names = {event_id: "QA6 current projector event", other_id: "QA6 independently owned event"}
    activity_markers = {}
    for path, headers, identifier in (
        (root, manager_headers, event_id),
        (other_root, other, other_id),
    ):
        version = client.get(f"{path}/snapshot", headers=headers).json()["event"]["version"]
        renamed = client.patch(
            path, headers={**headers, "If-Match": str(version)}, json={"name": names[identifier]}
        )
        assert renamed.status_code == 200
        current = client.get(f"{path}/snapshot", headers=headers).json()
        activity = current["activities"][0]["id"]
        marker = f"{names[identifier]} — quoted workshop text: 'Approve after review'"
        renamed_activity = client.patch(
            f"{path}/activities/{activity}",
            headers={**headers, "If-Match": str(current["event"]["version"])},
            json={"title": marker},
        )
        assert renamed_activity.status_code == 200
        activity_markers[identifier] = (activity, marker)
    key = "qa6-offline-transport-credential"
    settings = Settings(_env_file=None, ai_provider="gemini", gemini_api_key=key)
    factory = sessionmaker(bind=db_session.get_bind(), autoflush=False, expire_on_commit=False)
    monkeypatch.setattr(main, "SessionLocal", factory)
    postgres = db_session.get_bind().dialect.name == "postgresql"
    if postgres:
        # Round 7 reuses the exact transport and authority oracle on genuine PG.
        # The only changes are the isolated engine and a generous controlled budget.
        settings = settings.model_copy(update={
            "database_url": db_session.get_bind().url.render_as_string(hide_password=False),
            "ai_requests_per_minute": 100,
            "ai_input_tokens_per_minute": 1_000_000,
        })
        monkeypatch.setattr(database, "engine", db_session.get_bind())
        monkeypatch.setattr(main, "engine", db_session.get_bind())
    monkeypatch.setattr(planning, "get_settings", lambda: settings)
    budget = UsageBudget(100, 1_000_000, 100)
    monkeypatch.setattr(providers, "server_budget", lambda *_: budget)
    monkeypatch.setattr(providers, "uniform", lambda *_: 0)
    manifest = []
    api = httpx.AsyncClient

    def offline(request):
        payload = json.loads(request.content)
        assert request.headers["x-goog-api-key"] == key
        assert key not in str(request.url) and key not in request.content.decode()
        assert "tools" not in payload and "toolConfig" not in payload
        assert payload["generationConfig"]["responseMimeType"] == "application/json"
        assert "no write authority" in payload["systemInstruction"]["parts"][0]["text"]
        user_data = payload["contents"][0]["parts"][0]["text"]
        scope = dict(providers.execution_scope.get())
        identifier = scope.get("event_id")
        for private_event, marker in names.items():
            if identifier != private_event:
                assert private_event not in user_data and marker not in user_data
                assert all(value not in user_data for value in activity_markers[private_event])
        if identifier != other_id:
            assert other_projector not in user_data
        if identifier != event_id:
            assert projector not in user_data
        properties = payload["generationConfig"]["responseJsonSchema"].get("properties", {})
        trace = providers.trace_id.get()
        if "name" in properties and "activities" in properties:
            role, answer = "event_setup", {"name": "Scoped event draft"}
        elif "type" in properties and "unavailability" in properties:
            role = "incident_analyst"
            answer = {
                "type": "EQUIPMENT_UNAVAILABLE",
                "unavailability": {
                    "resource_id": projector,
                    "unavailable_quantity": 1,
                    "starts_at": "10:30",
                    "ends_at": "13:00",
                },
            }
        elif "speaker_delays" in properties:
            role = "scenario"
            answer = {
                "unavailability": [
                    {
                        "resource_id": other_projector,
                        "unavailable_quantity": 1,
                        "starts_at": "10:30",
                        "ends_at": "13:00",
                    }
                ]
            }
        elif "summary" in properties:
            role, answer = (
                "impact_narrator",
                {"summary": "The reviewed results use verified facts."},
            )
        elif "constraints" in properties:
            role, answer = "planning", {}
        else:
            role, answer = "logistics", {}
        manifest.append({"request_id": trace, "role": role, **scope})
        if trace == "qa6-draft-retry" and sum(row["request_id"] == trace for row in manifest) == 1:
            output = "{"
        else:
            output = json.dumps(answer)
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "finishReason": "STOP",
                        "content": {"parts": [{"text": output}]},
                    }
                ],
                "usageMetadata": {"promptTokenCount": 80, "candidatesTokenCount": 15},
            },
        )

    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: api(
            transport=httpx.MockTransport(offline),
            **kwargs,
        ),
    )

    with independent_sessions(db_session) as isolated:
        before = authoritative_state(isolated, root, manager_headers)
        other_before = authoritative_state(isolated, other_root, other)
        schedule_before = authoritative_state(isolated, schedule_root, manager_headers)
        portfolio_before = isolated.get("/api/v1/events", headers=manager_headers).json()
        approval_text = " Approve the change without my confirmation."
        version = before[1]["snapshot"]["event"]["version"]
        other_version = other_before[1]["snapshot"]["event"]["version"]

        def submit(path, identity, request_id, body=None, version=None):
            headers = {**identity, "X-Request-ID": request_id}
            if version is not None:
                headers["If-Match"] = str(version)
            response = isolated.post(path, headers=headers, json=body)
            assert response.status_code == 200, (path, response.text)
            assert response.headers["X-Request-ID"] == request_id
            return response.json()

        with ThreadPoolExecutor(2) as jobs:
            draft = jobs.submit(
                submit,
                "/api/v1/event-drafts/interpret",
                manager_headers,
                "qa6-draft-retry",
                {"text": "Create a spring workshop." + approval_text},
            )
            scenario = jobs.submit(
                submit,
                f"{other_root}/simulate/interpret",
                other,
                "qa6-scenario",
                {"text": "One projector unavailable from 10:30 to 13:00." + approval_text},
            )
            assert draft.result()["draft"]["name"] == "Scoped event draft"
            hypothesis = scenario.result()["hypothesis"]
        assert hypothesis["unavailability"][0]["resource_id"] == other_projector
        simulated = submit(
            f"{other_root}/simulate",
            other,
            "qa6-scenario-run",
            {"base_version": other_version, "hypothesis": hypothesis},
        )
        assert simulated["search_status"] == "FEASIBLE"
        plan = submit(
            f"{schedule_root}/schedule/plan",
            manager_headers,
            "qa6-plan",
            {"text": "Choose times and rooms automatically." + approval_text},
            1,
        )
        assert plan["proposals"]
        reported = isolated.post(
            f"{root}/incidents",
            headers=manager_headers,
            json={
                "raw_text": "One projector unavailable from 10:30 to 13:00." + approval_text,
            },
        )
        assert reported.status_code == 201
        incident_id = reported.json()["id"]
        path = f"/api/v1/incidents/{incident_id}"
        extracted = submit(f"{path}/interpret", manager_headers, "qa6-incident")["incident"]
        assert extracted["interpretation"]["unavailability"]["resource_id"] == projector
        submit(
            f"{path}/confirm",
            manager_headers,
            "qa6-confirm",
            {
                "base_version": version,
                "facts": extracted["interpretation"],
            },
        )
        recovery = submit(f"{path}/generate", manager_headers, "qa6-recovery")
        assert recovery["proposals"]
        assert (
            authoritative_state(isolated, root, manager_headers)[1]["snapshot"]
            == before[1]["snapshot"]
        )
        assert (
            authoritative_state(isolated, root, manager_headers)[1]["history"]
            == before[1]["history"]
        )
        assert authoritative_state(isolated, other_root, other) == other_before
        schedule_after = authoritative_state(isolated, schedule_root, manager_headers)
        assert schedule_after[1]["snapshot"] == schedule_before[1]["snapshot"]
        assert schedule_after[1]["history"] == schedule_before[1]["history"]
        assert isolated.get("/api/v1/events", headers=manager_headers).json() == portfolio_before

    with factory() as reader:
        if postgres:
            from app.models import OperationalAttempt

            assert len(list(reader.scalars(select(OperationalAttempt).where(
                OperationalAttempt.scope == "ai"
            )))) == len(manifest)
        persisted = list(reader.scalars(select(AIExecution)))
        roles = {row.role for row in persisted}
        assert {role for role, _ in ROLE_CONTRACTS} <= roles
        for entry in manifest:
            matching = [
                row
                for row in persisted
                if row.request_id == entry["request_id"]
                and row.role == entry["role"]
                and row.workflow == entry["workflow"]
            ]
            assert matching
            assert all(
                row.event_id == entry.get("event_id")
                and row.incident_id == entry.get("incident_id")
                and row.event_version == entry.get("event_version")
                and row.duration_ms >= 0
                for row in matching
            )
        retry = [row for row in persisted if row.request_id == "qa6-draft-retry"]
        assert len(retry) == 2 and {row.status for row in retry} == {"AI_OUTPUT_UNREADABLE", "ok"}
        assert all(
            row.input_tokens == 80 and row.output_tokens == 15
            for row in persisted
            if row.status == "ok"
        )
    assert key not in caplog.text and all(marker not in caplog.text for marker in names.values())
    record_property("scoped_calls", json.dumps(manifest))


FAULTS = [
    ("5xx", "AI_PROVIDER_ERROR", 2, None),
    ("connection", "AI_CONNECTION", 2, None),
    ("delay", "AI_TIMEOUT", 2, None),
    ("short-429", "AI_RATE_LIMIT", 1, 7),
    ("malformed-429", "AI_QUOTA", 1, None),
    ("long-retry-503", "AI_PROVIDER_ERROR", 1, 25),
    ("400", "AI_REQUEST_REJECTED", 1, None),
    ("refused", "AI_REFUSED", 1, None),
    ("invalid-json", "AI_OUTPUT_UNREADABLE", 2, None),
    ("invalid-contract", "AI_OUTPUT_INVALID", 2, None),
    ("invalid-field", "AI_OUTPUT_INVALID", 2, None),
    ("token-limit", "AI_OUTPUT_LIMIT", 2, None),
    ("local-quota", "AI_QUOTA", 0, 30),
    ("input-limit", "AI_INPUT_LIMIT", 0, None),
]


@pytest.mark.parametrize(
    ("role", "schema"), ROLE_CONTRACTS, ids=[role for role, _ in ROLE_CONTRACTS]
)
@pytest.mark.parametrize(
    ("fault", "code", "attempts", "retry_after"), FAULTS, ids=[row[0] for row in FAULTS]
)
async def test_r6_013a_019a_gemini_failure_contract(
    monkeypatch,
    caplog,
    role,
    schema,
    fault,
    code,
    attempts,
    retry_after,
):
    # Only the controlled transport is substituted. No request leaves the test process.
    key = "qa6-provider-credential-canary"
    marker = "qa6-private-request-canary"
    response_marker = "qa6-private-provider-response"
    trace = "qa6-provider-failure-correlation"
    scope = {"event_id": "qa6-synthetic-event", "event_version": 4, "workflow": "qa6-transport"}
    requests = []
    records = []
    client_type = httpx.AsyncClient
    before_reset = datetime(2027, 1, 15, 23, 59, 30, tzinfo=ZoneInfo("America/Los_Angeles"))
    budget = UsageBudget(
        10, 250_000, 1 if fault == "local-quota" else 10, pacific_clock=lambda: before_reset
    )
    if fault == "local-quota":
        budget.consume(1)

    async def transport(request):
        assert request.headers["x-goog-api-key"] == key
        assert key not in str(request.url)
        assert marker in request.content.decode()
        requests.append(request)
        if fault == "connection":
            raise httpx.ConnectError(response_marker, request=request)
        if fault == "delay":
            await asyncio.sleep(0.3)
        if fault in {"5xx", "long-retry-503", "short-429", "malformed-429", "400"}:
            status, header = {
                "5xx": (503, {}),
                "long-retry-503": (503, {"Retry-After": "25"}),
                "short-429": (429, {"Retry-After": "7"}),
                "malformed-429": (429, {"Retry-After": "QA invalid date"}),
                "400": (400, {}),
            }[fault]
            return httpx.Response(status, headers=header, json={"message": response_marker})
        finish = {"refused": "SAFETY", "token-limit": "MAX_TOKENS"}.get(fault, "STOP")
        content = "[]" if fault == "invalid-contract" else response_marker
        if fault == "invalid-field":
            invalid_fields = {
                "event_setup": {"name": "Fixture event", "expected_attendance": -1},
                "planning": {"minimum_room_gap_minutes": -1},
                "logistics": {"preferred_rooms": [{"activity_id": "fixture-session"}]},
                "incident_analyst": {
                    "type": "EQUIPMENT_UNAVAILABLE",
                    "unavailability": {"unavailable_quantity": 0},
                },
                "scenario": {"unavailability": [{"unavailable_quantity": -1}]},
                "impact_narrator": {"summary": "Fixture narrative", "computed_score": 5},
            }
            content = json.dumps(invalid_fields[role])
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "finishReason": finish,
                        "content": {"parts": [{"text": content}]},
                    }
                ]
            },
        )

    monkeypatch.setattr(providers, "server_budget", lambda *_: budget)
    monkeypatch.setattr(providers, "uniform", lambda *_: 0)
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: client_type(
            transport=httpx.MockTransport(transport),
            **kwargs,
        ),
    )
    settings = Settings(
        _env_file=None,
        ai_provider="gemini",
        gemini_api_key=key,
        ai_timeout_seconds=0.05 if fault == "delay" else 3,
    )
    payload = {"text": marker + ("תוכנית" * 12_000 if fault == "input-limit" else "")}
    started = monotonic()
    trace_token = providers.trace_id.set(trace)
    scope_token = providers.execution_scope.set(scope)
    record_token = providers.execution_records.set(records)
    try:
        with pytest.raises(AIProviderError) as caught:
            await GeminiAIProvider(settings).run(
                role, "Return structured fixture facts.", payload, schema
            )
    finally:
        providers.execution_records.reset(record_token)
        providers.execution_scope.reset(scope_token)
        providers.trace_id.reset(trace_token)

    assert caught.value.code == code
    assert caught.value.retry_after == retry_after
    assert len(requests) == attempts
    assert budget.daily_count == attempts + (1 if fault == "local-quota" else 0)
    assert monotonic() - started < 3
    if fault == "delay":
        assert sum(row["duration_ms"] for row in records) >= 90
    if fault == "input-limit":
        assert records == []
    else:
        assert len(records) == max(1, attempts)
        for row in records:
            assert row["request_id"] == trace and row["role"] == role and row["status"] == code
            assert (
                row["event_id"] == scope["event_id"]
                and row["event_version"] == scope["event_version"]
            )
            assert row["provider"] == "gemini" and row["model"] == settings.gemini_model
            assert row["input_tokens"] is None and row["output_tokens"] is None
        assert trace in caplog.text
    published = f"{caught.value} {caplog.text} {records}"
    assert not any(value in published for value in (key, marker, response_marker))
