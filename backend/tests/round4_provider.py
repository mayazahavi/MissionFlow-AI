"""Structured scenario fixtures for the isolated Playwright provider boundary."""

import re

from app.ai.providers import AIProviderError


def scenario_output(data):
    text = " ".join([data["text"], *data.get("clarification_answers", [])])
    context = data["context"]
    activities = {row["title"]: row["id"] for row in context["activities"]}
    resources = {row["name"]: row["id"] for row in context["resources"]}
    if "Controlled provider timeout" in text:
        raise AIProviderError("AI_TIMEOUT", "The provider timed out. Try again.")
    if "Controlled provider quota" in text:
        raise AIProviderError("AI_RATE_LIMIT", "The AI provider's quota was reached.", retryable=False)
    if "Controlled provider invalid response" in text:
        raise AIProviderError("AI_OUTPUT_INVALID", "The AI response could not be verified.", retryable=False)

    months = {"February": "02", "March": "03", "April": "04"}
    day = re.search(r"\b(February|March|April) (\d+), 2027", text)
    date = f"2027-{months[day[1]]}-{int(day[2]):02d}" if day else None
    spans = re.findall(r"(\d\d:\d\d)\s*(?:to|–|-)\s*(\d\d:\d\d)", text)
    questions = []
    rules = {}
    if "Networking Lunch" in text:
        rules["constraints"] = [{"activity_id": activities["Networking Lunch"], "preserve": True}]
    if "gap of 15 minutes" in text:
        rules["dependencies"] = [{"predecessor_id": activities["AI Innovation Panel"],
                                  "successor_id": activities["Closing Keynote"], "minimum_gap_minutes": 15}]
    if "speaker" in text.lower() or " is delayed by " in text or "מרצ" in text:
        title = next((name for name in activities if name in text), None)
        delay = re.search(r"(-?\d+) (?:minutes|דקות)", text)
        arrival = re.search(r"(?:before|arrives at|היא) (\d\d:\d\d)", text)
        minutes = int(delay[1]) if delay else None
        if minutes is not None and minutes < 0:
            return {"clarification_questions": ["Enter a nonnegative delay, or specify an explicit earlier slot."]}
        arrival_time = f"{date}T{arrival[1]}" if arrival and date else arrival[1] if arrival else None
        return {"speaker_delays": [{"activity_id": activities.get(title), "delay_minutes": minutes,
                                    "earliest_start": arrival_time}], "planning_rules": rules}

    if "restor" in text.lower() and "What if" in text:
        return {"unsupported_requirements": ["restore an approved outage"]}
    if any(phrase in text for phrase in ("room itself remains open", "instead of one throughout", "capacity is reduced", "attendance increases")):
        return {"unsupported_requirements": ["change room features, capacity, attendance or equipment demand"]}
    if "must also move" in text or "must start before" in text:
        return {"clarification_questions": ["Which of the contradictory requirements should the simulation use? Saved rules still apply."]}

    outage_text = text.split("Networking Lunch")[0] if "Networking Lunch" in text else text
    names = sorted((name for name in resources if name.casefold() in outage_text.casefold()), key=lambda name: outage_text.casefold().index(name.casefold()))
    if "one more projector" in text:
        names.append("Portable Projector")
    if "projectors fail" in text and "Portable Projector" not in names:
        names.append("Portable Projector")
    if "Grand Ballroom" in text and not names:
        names = ["Grand Ballroom"]
    if not names:
        questions.append("Which existing resource is unavailable?")
        if not spans:
            questions.append("What are the start and end times of the outage?")
    if "one technician" in text and "Sarah Levi" not in text:
        questions.extend(["Which technician is unavailable?", "When is the technician unavailable?"])
    if "must remain at 11:00" in text:
        rules["constraints"] = [{"activity_id": key, "preserve": True} for key in activities.values()]
    outages = []
    for index, name in enumerate(names):
        start, end = spans[min(index, len(spans) - 1)] if spans else (None, None)
        out = {"resource_id": resources.get(name, name), "starts_at": start, "ends_at": end}
        if date and start:
            out.update(starts_at=f"{date}T{start}", ends_at=f"{date}T{end}")
        if name == "Portable Projector":
            units = [int(value) for value in re.findall(r"#(\d+)", text)]
            count = (len(units) if units else 3 if "three" in text else 2 if any(term in text for term in ("both", "Two distinct units"))
                     else 1 if any(term in text for term in ("one of the two", "one Portable", "Only one of two")) else None)
            out.update(unavailable_quantity=count, unit_numbers=units)
        elif any(row["name"] == name and row["kind"] == "EQUIPMENT" for row in context["resources"]) and "both" in text:
            out["unavailable_quantity"] = 2
        outages.append(out)
    return {"unavailability": outages, "clarification_questions": questions, "planning_rules": rules}
