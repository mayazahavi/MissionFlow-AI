"""Launch a migrated, isolated browser-test backend.

The controlled responses belong to the browser fixtures. Production startup
does not import this module.
"""

import asyncio
import os
import re
import sys
from pathlib import Path

import uvicorn
from alembic import command
from alembic.config import Config
from sqlalchemy.engine import make_url

from app.ai.providers import AIProviderError, MockAIProvider
from app.config import get_settings
from tests.round4_provider import scenario_output


class Round3Provider(MockAIProvider):
    mode = "controlled_browser_test"
    model = "round3-test-fixtures"
    simulated = False
    failed_answers = set()
    scenario_timeouts = set()
    delayed_planning_events = set()

    async def run(self, role, instruction, data, schema):
        context = data.get("context", {})
        activities = {row["title"]: row["id"] for row in context.get("activities", [])}
        resources = {row["name"]: row["id"] for row in context.get("resources", [])}
        text = data.get("text", "")
        answers = data.get("manager_clarification") or ""
        payload = {}
        if role == "planning" and os.environ.get("MISSIONFLOW_E2E_ROUND6") == "1":
            marker = "Controlled planner pause. "
            if text.startswith(marker) and activities:
                key = next(iter(activities.values()))
                if key not in self.delayed_planning_events:
                    self.delayed_planning_events.add(key)
                    await asyncio.sleep(2)
                    raise AIProviderError(
                        "AI_PROVIDER_ERROR", "The AI provider is temporarily unavailable."
                    )
                text = text.removeprefix(marker)
        if role == "scenario":
            marker = "Controlled provider timeout. "
            if text.startswith(marker) and activities:
                event_key = next(iter(activities.values()))
                if event_key in self.scenario_timeouts:
                    data = {**data, "text": text.removeprefix(marker)}
                else:
                    self.scenario_timeouts.add(event_key)
            answers = data.get("clarification_answers", [])
            if answers and answers[-1].startswith(marker) and activities:
                event_key = next(iter(activities.values()))
                if event_key in self.scenario_timeouts:
                    data = {**data, "clarification_answers": [*answers[:-1], answers[-1].removeprefix(marker)]}
                else:
                    self.scenario_timeouts.add(event_key)
            return schema.model_validate(scenario_output(data))
        if role == "event_setup" and "Round 4 End-to-End Lab" in text:
            payload = {"name": "Round 4 End-to-End Lab", "venue": "Tel Aviv, Israel", "timezone": "Asia/Jerusalem",
                       "expected_attendance": 100, "local_starts_at": "2027-04-15T09:00", "local_ends_at": "2027-04-15T17:00",
                       "resource_placeholders": [
                           {"draft_id": "a", "name": "Room A", "kind": "ROOM", "capacity": 100},
                           {"draft_id": "b", "name": "Room B", "kind": "ROOM", "capacity": 100},
                           {"draft_id": "proj", "name": "Portable Projector", "kind": "EQUIPMENT", "quantity": 2, "capabilities": ["Portable Projector"]},
                       ], "activities": [
                           {"draft_id": f"demo-{suffix}", "title": f"Product Demonstration {suffix}", "duration_minutes": 60,
                            "attendance": 50, "resource_requirements": [{"kind": "EQUIPMENT", "capability": "Portable Projector", "units": 1}]}
                           for suffix in ("A", "B")
                       ]}
        elif role == "event_setup" and "Staff Availability Test" in text:
            payload = {
                "name": "Staff Availability Test", "venue": "Tel Aviv, Israel", "timezone": "Asia/Jerusalem",
                "local_starts_at": "2027-04-13T09:00", "local_ends_at": "2027-04-13T17:00",
                "expected_attendance": 80, "activities": [{
                    "draft_id": "presentation", "title": "Technical Presentation", "duration_minutes": 60,
                    "attendance": 80, "resource_requirements": [{"kind": "STAFF", "role": "AV technician", "units": 1}],
                }],
                "resource_placeholders": [
                    {"draft_id": "hall", "kind": "ROOM", "name": "Main Hall", "capacity": 100},
                    {"draft_id": "daniel", "kind": "STAFF", "name": "Daniel Cohen", "roles": ["AV technician"],
                     "availability": [{"start": "09:00", "end": "12:00"}]},
                ],
            }
        elif role == "event_setup" and "Availability Test" in text:
            payload = {
                "name": "Availability Test", "venue": "Tel Aviv", "expected_attendance": 80,
                "timezone_suggestion": "Asia/Jerusalem",
                "local_starts_at": "2027-04-12T09:00", "local_ends_at": "2027-04-12T17:00",
                "activities": [{"draft_id": "keynote", "title": "Opening Keynote", "duration_minutes": 60, "attendance": 80}],
                "resource_placeholders": [{"draft_id": "hall", "kind": "ROOM", "name": "Main Hall",
                    "capacity": 100, "availability": [{"start": "09:00", "end": "13:00"}]}],
            }
        elif role == "event_setup" and "Asia/Jerusalem" in text:
            payload = {"timezone": "Asia/Jerusalem"}
        elif role == "planning" and os.environ.get("MISSIONFLOW_E2E_ROUND6") == "1" and re.search(
            r"\bPreserve the [\w ]+ requirements\b", text,
        ):
            # Reproduce a provider classifying a saved baseline as unsupported.
            policy = re.search(r"\bPreserve the [\w ]+? requirements\b", text)
            payload = {"unsupported_requirements": [policy.group()]}
        elif role == "planning" and "mandatory for this preview" in text and "Product Demonstration A" in text:
            rooms = {row["name"]: row["id"] for row in context["rooms"]}
            payload = {"constraints": [{"activity_id": activities[f"Product Demonstration {suffix}"], "room_id": rooms[f"Room {suffix}"],
                                        "fixed_start": "2027-04-15T11:00:00+03:00", "fixed_end": "2027-04-15T12:00:00+03:00"}
                                       for suffix in ("A", "B")]}
        elif role == "planning" and re.search(r"\bfrom \d\d:\d\d to \d\d:\d\d in ", text):
            rooms = {row["name"]: row["id"] for row in context["rooms"]}
            event_start = context["event"]["starts_at"]
            date, offset = event_start[:10], event_start[-6:]
            rules = []
            for title, start, end, room in re.findall(
                r"Schedule (.+?)(?: on [A-Z][a-z]+ \d+, \d{4},?)? from (\d\d:\d\d) to (\d\d:\d\d) in ([^.]+)\.",
                text,
            ):
                rules.append({"activity_id": activities[title], "room_id": rooms[room],
                              "fixed_start": f"{date}T{start}:00{offset}", "fixed_end": f"{date}T{end}:00{offset}"})
            if "Keep all other activities" in text:
                explicit = {rule["activity_id"] for rule in rules}
                rules.extend({"activity_id": key, "preserve": True} for key in activities.values() if key not in explicit)
            payload = {"constraints": rules}
        elif role == "planning" and text.startswith(("Schedule Technical Presentation", "Schedule Opening Keynote")):
            clock = re.search(r"\bat (\d\d:\d\d)\b", text)[1]
            rooms = {row["name"]: row["id"] for row in context["rooms"]}
            date = context["event"]["starts_at"][:10]
            title = "Technical Presentation" if "Technical Presentation" in text else "Opening Keynote"
            payload = {"constraints": [{"activity_id": activities[title],
                "room_id": rooms["Main Hall"], "fixed_start": f"{date}T{clock}:00+03:00"}]}
        elif role == "incident_analyst":
            opening = next((name for name in activities if name.casefold() == "opening keynote"), None)
            if "Projector" in text:
                window = re.search(r"from (\d\d:\d\d) to (\d\d:\d\d)", text)
                start, end = window.groups() if window else ("10:30", "13:00")
                units = [int(number) for number in re.findall(r"Portable Projector (?:unit )?#(\d+)", text)]
                payload = {"type": "EQUIPMENT_UNAVAILABLE", "unavailability": {
                    "resource_id": resources["Portable Projector"], "starts_at": start, "ends_at": end,
                    "unavailable_quantity": len(units) if units else 1 if "Exactly one" in text else 2 if "Both" in text else None,
                    "unit_numbers": units,
                }, "preserve_activity_ids": list(activities.values()) if "remain fixed" in text else []}
            elif "Innovation Room will be unavailable" in text:
                window = re.search(r"from (\d\d:\d\d) to (\d\d:\d\d)", text)
                start, end = window.groups() if window else ("10:30", "12:30")
                payload = {"type": "ROOM_UNAVAILABLE", "unavailability": {
                    "resource_id": resources["Innovation Room"], "starts_at": start, "ends_at": end,
                }}
            elif "Sarah Levi" in text:
                payload = {"type": "STAFF_UNAVAILABLE", "unavailability": {
                    "resource_id": resources["Sarah Levi"], "starts_at": "09:00", "ends_at": "14:00",
                }}
            elif "Closing Keynote" in text:
                panel, lunch, closing = (activities[key] for key in ("AI Innovation Panel", "Networking Lunch", "Closing Keynote"))
                payload = {"type": "SPEAKER_DELAY", "activity_id": panel, "delay_minutes": 30,
                    "preserve_activity_ids": [lunch], "planning_rules": {
                        "constraints": [{"activity_id": panel, "earliest_start": "2027-03-15T11:00:00+02:00"}],
                        "dependencies": [{"predecessor_id": panel, "successor_id": closing, "minimum_gap_minutes": 15}],
                    }}
            elif opening and opening.casefold() in text.casefold():
                delay = re.search(r"\b(\d+)\s+minutes?\b", text, re.IGNORECASE)
                payload = {"type": "SPEAKER_DELAY", "activity_id": activities[opening],
                           "delay_minutes": int(delay[1]) if delay else None}
            elif os.environ.get("MISSIONFLOW_E2E_ROUND6") == "1" and re.search(
                r"(?:cannot start before|לא יכול(?:ה)? להתחיל לפני)\s+\d\d:\d\d", text,
            ):
                affected = next((key for title, key in activities.items() if title in text), None)
                dependencies = [
                    edge for edge in context.get("planning_rules", {}).get("dependencies", [])
                    if edge["predecessor_id"] == affected
                ]
                payload = {"type": "SPEAKER_DELAY", "activity_id": affected,
                           "planning_rules": {"dependencies": dependencies}}
            else:
                affected = activities.get("Product Demonstration A") if answers else None
                if affected and affected not in self.failed_answers:
                    self.failed_answers.add(affected)
                    raise AIProviderError("AI_TIMEOUT", "The AI provider timed out. Retry this step.", retryable=True)
                payload = {"type": "SPEAKER_DELAY", "activity_id": affected,
                    "delay_minutes": 45 if answers else None, "clarification_questions": [
                        "Which speaker is running late?", "Which activity is delayed?", "How many minutes late?",
                    ]}
        elif role not in {"logistics", "planning"}:
            return await super().run(role, instruction, data, schema)
        return schema.model_validate(payload)


def main():
    settings = get_settings()
    if settings.environment != "test" or "missionflow-playwright-" not in settings.database_url:
        raise RuntimeError("Browser QA requires a fresh isolated Playwright database.")
    round6 = os.environ.get("MISSIONFLOW_E2E_ROUND6") == "1"
    if round6:
        url = make_url(settings.database_url)
        path = Path(url.database or "")
        if (
            url.drivername != "sqlite"
            or url.query
            or path.resolve().parent != Path("data").resolve()
            or not re.fullmatch(r"missionflow-playwright-round6-[\w-]+\.db", path.name)
            or path.is_symlink()
            or settings.enable_demo_seed
        ):
            raise RuntimeError("Round 6 only accepts a dedicated SQLite test database.")
    migration = Config("alembic.ini", attributes={"configure_logger": False})
    command.upgrade(migration, "head")
    if settings.ai_provider == "mock":
        from app.api import planning, simulations

        if round6 or os.environ.get("MISSIONFLOW_E2E_ROUND5") == "1":
            from tests.round5_provider import Round5Provider

            planning.build_provider = lambda _: Round5Provider()
        else:
            planning.build_provider = lambda _: Round3Provider()
        solve = simulations.solve_schedule

        def solve_for_browser(event, *args, **kwargs):
            if event.name == "Round 4 Zero Search Budget":
                kwargs["time_limit"] = 0
            return solve(event, *args, **kwargs)

        simulations.solve_schedule = solve_for_browser
        narrate = simulations._narrate
        failed_narrations = set()

        async def narrate_for_browser(request, event, evidence):
            if event.name == "Round 4 Narration Recovery" and event.id not in failed_narrations:
                failed_narrations.add(event.id)
                raise AIProviderError("AI_TIMEOUT", "The explanation timed out.", retryable=True)
            return await narrate(request, event, evidence)

        simulations._narrate = narrate_for_browser
    if round6 and os.environ.get("MISSIONFLOW_E2E_MEASURE_SQL") == "1":
        instrument_query_counts()
    uvicorn.run("app.main:app", host="127.0.0.1", port=int(sys.argv[1]))


def instrument_query_counts():
    from contextvars import ContextVar

    from sqlalchemy import event

    from app.database import engine
    from app.main import app

    query_count = ContextVar("round6_query_count", default=None)

    @event.listens_for(engine, "before_cursor_execute")
    def count_query(*_):
        active = query_count.get()
        if active is not None:
            active[0] += 1

    @app.middleware("http")
    async def query_count_header(request, next_request):
        active = [0]
        token = query_count.set(active)
        try:
            response = await next_request(request)
            response.headers["X-QA-Query-Count"] = str(active[0])
            return response
        finally:
            query_count.reset(token)


if __name__ == "__main__":
    main()
