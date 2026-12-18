"""Change the durable AI gate from an authorized server-side environment."""

import argparse

from app.config import get_settings
from app.database import engine
from app.services.durable_admission import DurableAdmission


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("enable", "disable"))
    args = parser.parse_args()
    settings = get_settings()
    if settings.environment != "production" or engine.dialect.name != "postgresql":
        parser.error(
            "This operation requires an explicitly configured production PostgreSQL environment."
        )
    if args.action == "enable" and (
        not settings.ai_dispatch_enabled or not settings.gemini_api_key
    ):
        parser.error(
            "Enable requires the explicit AI_ENABLED opt-in and server-side provider configuration."
        )
    DurableAdmission(engine, settings).set_ai_enabled(args.action == "enable")
    print(f"Durable AI gate: {args.action}d")


if __name__ == "__main__":
    main()
