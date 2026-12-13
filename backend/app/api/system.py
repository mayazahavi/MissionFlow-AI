from __future__ import annotations

from fastapi import APIRouter

from app.config import get_settings

router = APIRouter(prefix="/system", tags=["system"])


@router.get("/capabilities")
def capabilities() -> dict[str, object]:
    settings = get_settings()
    return {
        "ai_provider": settings.ai_provider,
        "ai_model": (
            settings.gemini_model
            if settings.ai_provider == "gemini"
            else settings.openai_model
            if settings.ai_provider == "openai"
            else "missionflow-deterministic-v1"
        ),
        "simulated": settings.ai_provider == "mock",
        "ai_configured": bool(settings.gemini_api_key)
        if settings.ai_provider == "gemini"
        else (bool(settings.openai_api_key) if settings.ai_provider == "openai" else True),
        "max_proposals": settings.ai_max_proposals,
        "hard_constraints": ["C1", "C2", "C3", "C4", "C5"],
    }
