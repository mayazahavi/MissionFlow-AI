import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import jwt.api_jwt
import pytest
from sqlalchemy.orm import Session

from app.ai.agents import EventSetupAgent, ImpactNarrator, IncidentAnalysisAgent, PlanningAgent
from app.ai.contracts import PlanningIntent
from app.ai.providers import AIProviderError
from app.models import Event, Proposal
from app.schemas import ImpactNarrative
from tests.conftest import create_and_analyze_incident
from tests.test_operational_continuity import make_event
from tests.test_qa_round3 import at, equipment_event
from tests.test_qa_round4_simulations import authoritative_state, run_scenario
from tests.test_qa_round5_screens import independent_sessions
from tests.test_v4_workflows import register


@pytest.mark.parametrize("kind", ["schedule", "recovery"])
def test_r6_013c_verified_options_survive_narration_failure(
    client,
    db_session,
    manager_headers,
    event_id,
    monkeypatch,
    kind,
):
    solve_calls = []
    narrative_calls = []
    from app.ai import orchestrator

    solve = orchestrator.solve_schedule

    def count_search(*args, **kwargs):
        solve_calls.append(1)
        return solve(*args, **kwargs)

    explain_success = False

    async def narrate(_self, diff, evidence):
        narrative_calls.append({"diff": diff, "impact": evidence})
        if not explain_success:
            raise AIProviderError("AI_TIMEOUT", "The explanation did not complete in time.")
        return ImpactNarrative(summary="The computed plan meets the verified event constraints.")

    monkeypatch.setattr(orchestrator, "solve_schedule", count_search)
    monkeypatch.setattr(ImpactNarrator, "run", narrate)
    if kind == "recovery":
        root = f"/api/v1/events/{event_id}"
        baseline = client.get(f"{root}/snapshot", headers=manager_headers).json()
        _, draft = create_and_analyze_incident(client, manager_headers, event_id)
    else:
        root, baseline, _, _ = make_event(client, manager_headers)
        generated = client.post(
            f"{root}/schedule/plan",
            headers={**manager_headers, "If-Match": "1"},
            json={"text": "Choose times and rooms automatically."},
        )
        assert generated.status_code == 200
        draft = generated.json()["proposals"][0]
    assert draft["validation"]["feasible"] and draft["status"] == "VALIDATED"
    assert draft["agent_metadata"]["narration_error"] == "AI_TIMEOUT" and not draft["explanation"]
    count = len(narrative_calls)
    explain_success = True
    path = f"/api/v1/proposals/{draft['id']}/explain"
    response = client.post(path, headers=manager_headers)
    assert response.status_code == 200
    explained = response.json()
    assert len(solve_calls) == 1 and len(narrative_calls) == count + 1
    assert explained["agent_metadata"]["narration_error"] is None and explained["explanation"]
    for field in ("id", "kind", "base_version", "changes", "impact", "validation", "score"):
        assert explained[field] == draft[field]
    assert client.post(path, headers=manager_headers).json() == explained
    assert len(narrative_calls) == count + 1
    assert client.get(f"{root}/snapshot", headers=manager_headers).json() == baseline
    audits = client.get(f"{root}/history", headers=manager_headers).json()
    assert not any(entry.get("proposal_id") == draft["id"] for entry in audits)
    assert db_session.get(Proposal, draft["id"]).explanation == explained["explanation"]


@pytest.mark.parametrize("state", ["past-expiry", "changed-during-provider-call"])
def test_r6_013e_stale_narration_does_not_overwrite_reviewed_proposal(
    client,
    db_session,
    manager_headers,
    monkeypatch,
    state,
):
    root, _, _, _ = make_event(client, manager_headers)
    generated = client.post(
        f"{root}/schedule/plan",
        headers={**manager_headers, "If-Match": "1"},
        json={"text": "Choose the event schedule automatically."},
    )
    assert generated.status_code == 200
    result = generated.json()["proposals"][0]
    stored = db_session.get(Proposal, result["id"])
    stored.explanation = ""
    stored.agent_metadata = {**stored.agent_metadata, "narration_error": "AI_TIMEOUT"}
    if state == "past-expiry":
        stored.created_at = datetime.now(UTC) - timedelta(days=8)
    db_session.commit()
    calls = []

    async def narrate(_self, _diff, _impact):
        calls.append(1)
        if state == "changed-during-provider-call":
            with Session(db_session.get_bind()) as concurrent_db:
                event = concurrent_db.get(Event, stored.event_id)
                event.version += 1
                concurrent_db.commit()
        return ImpactNarrative(
            summary="This belongs to a preview reviewed before the event changed."
        )

    monkeypatch.setattr(ImpactNarrator, "run", narrate)
    response = client.post(f"/api/v1/proposals/{result['id']}/explain", headers=manager_headers)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "STALE_PROPOSAL"
    assert len(calls) == (0 if state == "past-expiry" else 1)
    db_session.refresh(stored)
    assert stored.explanation == "" and stored.agent_metadata["narration_error"] == "AI_TIMEOUT"


def test_r6_013e_late_incident_interpretation_requires_fresh_event_version(
    client,
    manager_headers,
    event_id,
    db_session,
    monkeypatch,
):
    root = f"/api/v1/events/{event_id}"
    before = client.get(f"{root}/snapshot", headers=manager_headers).json()
    version = before["event"]["version"]
    reported = client.post(
        f"{root}/incidents",
        headers=manager_headers,
        json={
            "raw_text": "The opening keynote speaker will arrive 30 minutes late.",
        },
    )
    assert reported.status_code == 201
    path = f"/api/v1/incidents/{reported.json()['id']}"
    original = IncidentAnalysisAgent.run
    with independent_sessions(db_session) as independent:

        async def delayed(agent, *args, **kwargs):
            extracted = await original(agent, *args, **kwargs)
            changed = await asyncio.to_thread(
                independent.patch,
                root,
                headers={**manager_headers, "If-Match": str(version)},
                json={"description": "Current event details"},
            )
            assert changed.status_code == 200, changed.text
            return extracted

        monkeypatch.setattr(IncidentAnalysisAgent, "run", delayed)
        interpreted = independent.post(f"{path}/interpret", headers=manager_headers)
        assert interpreted.status_code == 409, interpreted.text
        assert interpreted.json()["detail"]["code"] == "STALE_INTERPRETATION"
        incident = independent.get(path, headers=manager_headers).json()
        assert incident["status"] == "FAILED" and not incident["confirmed_facts"]
        assert not incident["interpretation_version"]
        assert independent.get(f"{path}/proposals", headers=manager_headers).json() == []
        current = independent.get(f"{root}/snapshot", headers=manager_headers).json()
        assert current["event"]["version"] == version + 1
        assert current["activities"] == before["activities"]
        assert current["resources"] == before["resources"]

        monkeypatch.setattr(IncidentAnalysisAgent, "run", original)
        retried = independent.post(f"{path}/interpret", headers=manager_headers)
        assert retried.status_code == 200
        assert retried.json()["incident"]["interpretation_version"] == version + 1


def test_r6_013e_late_planner_clarification_has_no_authority_on_new_version(
    client,
    manager_headers,
    db_session,
    monkeypatch,
):
    root, _, _, _ = make_event(client, manager_headers)
    with independent_sessions(db_session) as independent:

        async def clarify(_agent, *_args, **_kwargs):
            changed = await asyncio.to_thread(
                independent.patch,
                root,
                headers={**manager_headers, "If-Match": "1"},
                json={"description": "Updated planning context"},
            )
            assert changed.status_code == 200
            return PlanningIntent(clarification_questions=["Which timing do you prefer?"])

        monkeypatch.setattr(PlanningAgent, "run", clarify)
        response = independent.post(
            f"{root}/schedule/plan",
            headers={**manager_headers, "If-Match": "1"},
            json={"text": "Plan an appropriate schedule."},
        )
        assert response.status_code == 409, response.text
        assert response.json()["detail"]["code"] == "STALE_EVENT_VERSION"
        snapshot = independent.get(f"{root}/snapshot", headers=manager_headers).json()
        assert snapshot["event"]["version"] == 2
        assert independent.get(f"{root}/schedule/proposals", headers=manager_headers).json() == []


def test_r6_013e_late_draft_clarification_cannot_overwrite_manual_edit(
    client,
    manager_headers,
    db_session,
    monkeypatch,
):
    created = client.post(
        "/api/v1/event-drafts/interpret",
        headers=manager_headers,
        json={"text": "Create a workshop."},
    ).json()
    path = f"/api/v1/event-drafts/{created['id']}"
    original = EventSetupAgent.run
    with independent_sessions(db_session) as independent:

        async def delayed(agent, *args, **kwargs):
            answer = await original(agent, *args, **kwargs)
            edited = await asyncio.to_thread(
                independent.patch,
                path,
                headers=manager_headers,
                json={
                    "base_version": created["version"],
                    "draft": {**created["draft"], "name": "User's latest edit"},
                },
            )
            assert edited.status_code == 200
            return answer

        monkeypatch.setattr(EventSetupAgent, "run", delayed)
        result = independent.post(
            f"{path}/clarify",
            headers=manager_headers,
            json={
                "base_version": created["version"],
                "draft": created["draft"],
                "text": "There will be 25 people.",
            },
        )
        assert result.status_code == 409, result.text
        current = independent.get(path, headers=manager_headers).json()
        assert current["version"] == created["version"] + 1
        assert current["draft"]["name"] == "User's latest edit"


def test_r6_006d_simulation_narration_receipt_stays_scoped_and_time_bounded(
    client,
    manager_headers,
    monkeypatch,
):
    from app.api import simulations

    root, _, snapshot, projector = equipment_event(client, manager_headers)
    sibling, _, _, _ = equipment_event(client, manager_headers)
    foreign = register(client, "qa6-foreign-narration@example.com")
    baseline = authoritative_state(client, root, manager_headers)
    version = snapshot()["event"]["version"]
    explanations = 0
    searches = 0
    solver = simulations.solve_schedule

    async def controlled_narration(_diff, _evidence):
        nonlocal explanations
        explanations += 1
        if explanations == 1:
            raise AIProviderError("AI_TIMEOUT", "The explanation timed out.")
        return ImpactNarrative(summary="The plan respects all verified resource limits.")

    def count_search(*args, **kwargs):
        nonlocal searches
        searches += 1
        return solver(*args, **kwargs)

    pipeline = SimpleNamespace(impact_agent=SimpleNamespace(run=controlled_narration))
    monkeypatch.setattr(simulations, "orchestrator", lambda *_: pipeline)
    monkeypatch.setattr(simulations, "solve_schedule", count_search)
    simulated = run_scenario(
        client,
        root,
        manager_headers,
        version,
        {
            "unavailability": [
                {
                    "resource_id": projector,
                    "unavailable_quantity": 1,
                    "starts_at": at("10:30"),
                    "ends_at": at("13:00"),
                }
            ]
        },
    )
    assert simulated.status_code == 200
    token = simulated.json()["narration_retry_token"]
    assert token and searches == explanations == 1
    narration_path = f"{root}/simulate/narrate"
    assert client.post(narration_path, headers=foreign, json={"token": token}).status_code == 404
    sibling_retry = client.post(
        f"{sibling}/simulate/narrate", headers=manager_headers, json={"token": token}
    )
    assert sibling_retry.status_code == 404
    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code
        == 401
    )
    access = manager_headers["Authorization"].removeprefix("Bearer ")
    for wrong in (token + ".invalid-format", access):
        assert (
            client.post(narration_path, headers=manager_headers, json={"token": wrong}).status_code
            == 422
        )
    assert searches == explanations == 1

    for _ in range(2):
        retried = client.post(narration_path, headers=manager_headers, json={"token": token})
        assert retried.status_code == 200
    assert searches == 1 and explanations == 3
    future = datetime.now(UTC) + timedelta(minutes=11)

    class AfterReceiptExpiry(datetime):
        @classmethod
        def now(cls, tz=None):
            return future.astimezone(tz) if tz else future.replace(tzinfo=None)

    with monkeypatch.context() as controlled_clock:
        controlled_clock.setattr(jwt.api_jwt, "datetime", AfterReceiptExpiry)
        expired = client.post(narration_path, headers=manager_headers, json={"token": token})
        assert expired.status_code == 422
    assert explanations == 3
    assert authoritative_state(client, root, manager_headers) == baseline
    updated = client.patch(
        root,
        headers={**manager_headers, "If-Match": str(version)},
        json={"name": "QA Changed Version"},
    )
    assert updated.status_code == 200
    stale = client.post(narration_path, headers=manager_headers, json={"token": token})
    assert stale.status_code == 409
    assert searches == 1 and explanations == 3
