"""Check the configured Gemini model without generating content or displaying credentials."""

import asyncio

import httpx

from app.ai.providers import AIProviderError, GeminiAIProvider
from app.config import get_settings


def main():
    settings = get_settings()
    if settings.ai_provider != "gemini":
        raise SystemExit("Select AI_PROVIDER=gemini in the backend environment.")
    try:
        provider = GeminiAIProvider(settings)
        provider.require_configuration()
        result = asyncio.run(provider.model_info())
    except AIProviderError as exc:
        raise SystemExit(f"{exc.code}: {exc}") from None
    except (httpx.RequestError, ValueError):
        raise SystemExit("The Gemini model metadata request failed.") from None
    print(f"{result['model']}: generateContent advertised")
    print("Confirm the key's project, free tier and actual rate limits in Google AI Studio.")


if __name__ == "__main__":
    main()
