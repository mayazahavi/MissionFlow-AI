"""Deterministic Round 5 extraction fixtures for the isolated browser server."""

import os

from app.ai.providers import AIProviderError, GeminiAIProvider
from tests.run_round3_server import Round3Provider


class Round5Provider(Round3Provider):
    mode = "controlled_browser_test"
    model = "round5-test-fixtures"
    failed_clarifications = set()

    async def explain_impact(self, diff, impact, event_context):
        return await GeminiAIProvider.explain_impact(self, diff, impact, event_context)

    async def run(self, role, instruction, data, schema):
        language = data.get("response_language")
        if language is not None:
            assert language in {"en", "he"}
            assert f"in {'Hebrew' if language == 'he' else 'English'}." in instruction
        if role == "impact_narrator":
            assert language is not None
            return schema(summary=(
                "התוצאות המאומתות עומדות באילוצים שנבדקו. השינויים מוצגים בתצוגה המקדימה."
                if language == "he" else
                "The verified results satisfy the checked constraints. The preview shows the proposed changes."
            ))
        context = data.get("context") or {}
        activities = {row["title"]: row["id"] for row in context.get("activities", [])}
        resources = {row["name"]: row["id"] for row in context.get("resources", context.get("rooms", []))}
        text = data.get("text", "")
        draft_name = (data.get("draft") or {}).get("name")
        if (role == "event_setup" and draft_name == "Q5 Language Workshop"
                and os.environ.get("MISSIONFLOW_E2E_ROUND6") == "1"
                and text.startswith("Controlled failed clarification. ")
                and text not in self.failed_clarifications):
            self.failed_clarifications.add(text)
            raise AIProviderError("AI_TIMEOUT", "The AI provider timed out. Retry this step.")
        if role == "event_setup" and ("Q5 Language" in text or "Q5 AI Journey" in text or
                                     draft_name in {"Q5 AI Journey", "Q5 Language Workshop"}):
            journey = "Q5 AI Journey" in text or draft_name == "Q5 AI Journey"
            capacity = 100 if "Room A has 100 seats" in text else None
            rooms = [{"draft_id": "a", "name": "Room A", "kind": "ROOM", "capacity": capacity,
                      "capabilities": ["Projector", "Wi-Fi"]}]
            activities = [{"draft_id": "opening", "title": "Opening", "duration_minutes": 60, "attendance": 80}]
            if journey:
                rooms.extend([
                    {"draft_id": "b", "name": "Room B", "kind": "ROOM", "capacity": 100,
                     "capabilities": ["Projector", "Wi-Fi"]},
                    *[{"draft_id": f"tech-{suffix}", "name": f"Technician {suffix.upper()}", "kind": "STAFF",
                       "roles": ["AV technician"]} for suffix in ("a", "b")],
                    {"draft_id": "projector", "name": "Portable Projector", "kind": "EQUIPMENT", "quantity": 2,
                     "capabilities": ["Portable Projector"]},
                ])
                activities.append({"draft_id": "workshop", "title": "Workshop", "duration_minutes": 60, "attendance": 40})
                for activity in activities:
                    activity["resource_requirements"] = [
                        {"kind": "STAFF", "role": "AV technician", "units": 1},
                        {"kind": "EQUIPMENT", "capability": "Portable Projector", "units": 1},
                    ]
            payload = {
                "name": "Q5 AI Journey" if journey else "Q5 Language Workshop",
                "timezone": "Asia/Jerusalem", "venue": "Tel Aviv", "local_starts_at": "2027-05-20T09:00",
                "local_ends_at": "2027-05-20T17:00", "activities": activities, "resource_placeholders": rooms,
                "planning_rules": {"dependencies": [{"predecessor_id": "opening", "successor_id": "workshop",
                                                      "minimum_gap_minutes": 0}]} if journey else {},
                "clarification_questions": [] if capacity else [
                    "כמה מקומות יש בחדר Room A?" if language == "he" else "What is the seating capacity of Room A?",
                ],
            }
            return schema.model_validate({key: value for key, value in payload.items() if key in schema.model_fields})
        if role == "planning" and {"Opening", "Workshop"} <= activities.keys() and not data.get("confirmed_facts"):
            constraints = [] if "10:00" not in text else [
                {"activity_id": activities[name], "fixed_start": f"2027-05-20T{time}:00+03:00", "room_id": resources[room]}
                for name, time, room in (("Opening", "10:00", "Room A"), ("Workshop", "11:00", "Room B"))
            ]
            return schema.model_validate({"constraints": constraints})
        if role == "incident_analyst" and "Technician A" in resources and "Technician A" in text:
            return schema.model_validate({"type": "STAFF_UNAVAILABLE", "unavailability": {
                "resource_id": resources["Technician A"], "starts_at": "2027-05-20T10:00", "ends_at": "2027-05-20T11:00",
            }})
        if role == "incident_analyst" and {"Starts Now", "Evening"} <= activities.keys() and text.startswith("Clock fixture"):
            affected = "Evening" if "resolved" in text else "Starts Now" if "options" in text else None
            return schema.model_validate({"type": "SPEAKER_DELAY", "activity_id": activities.get(affected),
                                          "delay_minutes": 30 if affected else None})
        if role in {"incident_analyst", "scenario"} and "Portable Projector" in text and "Product Demonstration A" in activities:
            window = {"resource_id": resources["Portable Projector"], "starts_at": "2027-04-15T10:30",
                      "ends_at": "2027-04-15T13:00", "unavailable_quantity": 1}
            return schema.model_validate({"type": "EQUIPMENT_UNAVAILABLE", "unavailability": window} if role == "incident_analyst"
                                         else {"unavailability": [window]})
        if role == "scenario" and {"Opening", "Workshop"} <= activities.keys() and "Room B" in text:
            return schema.model_validate({"unavailability": [{
                "resource_id": resources["Room B"], "starts_at": "2027-05-20T11:00", "ends_at": "2027-05-20T12:00",
            }]})
        return await super().run(role, instruction, data, schema)
