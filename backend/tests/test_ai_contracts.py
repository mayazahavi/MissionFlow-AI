from __future__ import annotations

import asyncio
from typing import Any

import pytest
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.ai.orchestrator import AIOrchestrator
from app.ai.providers import AIProvider, AIProviderError
from app.config import get_settings
from app.models import Incident, IncidentStatus, User
from app.schemas import CandidatePlanSet, ImpactNarrative, IncidentInterpretation
from app.scripts.seed import seed_id
from app.services.constraints import ConstraintService
from app.services.events import load_event


class FailingProvider(AIProvider):
    mode = "mock"
    model = "failing-test-provider"
    simulated = True

    async def interpret_incident(
        self, raw_text: str, event_context: dict[str, Any]
    ) -> IncidentInterpretation:
        raise AIProviderError("AI_TIMEOUT", "Provider timed out")

    async def generate_candidates(
        self, interpretation: IncidentInterpretation, event_context: dict[str, Any]
    ) -> CandidatePlanSet:
        raise AssertionError("planning must not run after interpretation failure")

    async def explain_impact(
        self, diff: list[dict[str, Any]], impact: dict[str, Any], event_context: dict[str, Any]
    ) -> ImpactNarrative:
        raise AssertionError("impact must not run after interpretation failure")


class FabricatedReferenceProvider(FailingProvider):
    model = "fabricated-reference-provider"

    async def interpret_incident(
        self, raw_text: str, event_context: dict[str, Any]
    ) -> IncidentInterpretation:
        return IncidentInterpretation(
            type="SPEAKER_DELAY",
            activity_id="ACT-999-NOT-A-REAL-ID",
            delay_minutes=30,
            confidence=0.99,
        )


def make_incident(db: Session) -> tuple[object, Incident]:
    event = load_event(db, seed_id("event:nova"))
    manager = db.get(User, seed_id("user:manager"))
    incident = Incident(
        event_id=event.id,
        reported_by_id=manager.id,
        raw_text="The opening keynote is 30 minutes late.",
    )
    db.add(incident)
    db.commit()
    return event, incident


def test_invalid_structured_output_is_rejected() -> None:
    with pytest.raises(ValidationError):
        IncidentInterpretation.model_validate(
            {
                "type": "SPEAKER_DELAY",
                "activity_id": 42,
                "delay_minutes": -30,
                "confidence": 2,
            }
        )


def test_provider_failure_preserves_event(db_session: Session) -> None:
    event, incident = make_incident(db_session)
    original_version = event.version
    original_times = [(item.id, item.starts_at, item.ends_at) for item in event.activities]
    orchestrator = AIOrchestrator(
        provider=FailingProvider(),
        constraints=ConstraintService(),
        settings=get_settings(),
    )
    with pytest.raises(AIProviderError):
        asyncio.run(orchestrator.analyze(db_session, event, incident))
    assert incident.status == IncidentStatus.FAILED
    refreshed = load_event(db_session, event.id)
    assert refreshed.version == original_version
    assert [
        (item.id, item.starts_at, item.ends_at) for item in refreshed.activities
    ] == original_times


def test_fabricated_reference_requires_clarification(db_session: Session) -> None:
    event, incident = make_incident(db_session)
    orchestrator = AIOrchestrator(
        provider=FabricatedReferenceProvider(),
        constraints=ConstraintService(),
        settings=get_settings(),
    )
    response = asyncio.run(orchestrator.analyze(db_session, event, incident))
    assert response.incident.status == IncidentStatus.NEEDS_CLARIFICATION
    assert response.proposals == []
    assert load_event(db_session, event.id).version == 7
