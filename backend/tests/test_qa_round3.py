from collections import Counter
from dataclasses import replace
from datetime import datetime

from app.ai.contracts import DraftContent, IncidentExtraction, IncidentFacts, LogisticsStrategies, PlanningIntent, Unavailability
from app.ai.draft_merge import refresh_draft_checks
from app.ai.incident_facts import ground_incident
from app.ai.orchestrator import event_context, facts_problems
from app.models import IncidentStatus, Proposal, ProposalStatus
from app.services.constraints import ConstraintService, as_utc, capacity_segments, impact_for_diff
from app.services.events import load_event
from app.services.schedule_solver import solve_schedule


def at(clock):
    return f"2027-04-15T{clock}:00+03:00"


def equipment_event(client, headers):
    response = client.post("/api/v1/events", headers=headers, json={
        "name": "Equipment Quantity Test", "timezone": "Asia/Jerusalem",
        "starts_at": at("09:00"), "ends_at": at("17:00"),
        "resources": [
            {"kind": "ROOM", "name": "Room A", "code": "ROOM-A", "capacity": 100},
            {"kind": "ROOM", "name": "Room B", "code": "ROOM-B", "capacity": 100},
            {"kind": "EQUIPMENT", "name": "Portable Projector", "code": "PROJECTOR", "quantity": 2,
             "capabilities": ["Portable Projector"]},
        ],
    })
    assert response.status_code == 201, response.text
    event_id = response.json()["id"]
    root = f"/api/v1/events/{event_id}"

    def snapshot():
        return client.get(root + "/snapshot", headers=headers).json()

    rows = snapshot()
    rooms = {row["code"]: row["id"] for row in rows["resources"]}
    for index, suffix in enumerate(("A", "B")):
        version = rows["event"]["version"] + index
        response = client.post(root + "/activities", headers={**headers, "If-Match": str(version)}, json={
            "title": f"Product Demonstration {suffix}", "code": f"DEMO-{suffix}",
            "starts_at": at("11:00"), "ends_at": at("12:00"), "room_id": rooms[f"ROOM-{suffix}"],
            "assignments": [{"resource_id": rooms["PROJECTOR"], "units": 1}],
            "resource_requirements": [{"kind": "EQUIPMENT", "capability": "Portable Projector", "units": 1}],
        })
        assert response.status_code == 201, response.text
    return root, event_id, snapshot, rooms["PROJECTOR"]


def test_partial_outages_use_effective_capacity_in_solver_validator_approval_and_restore(client, db_session, manager_headers):
    root, event_id, snapshot, projector = equipment_event(client, manager_headers)
    baseline = snapshot()
    event = load_event(db_session, event_id)
    closures = tuple(Unavailability(resource_id=projector, unavailable_quantity=1, starts_at=at(start), ends_at=at(end))
                     for start, end in [("10:30", "13:00"), ("11:00", "12:00")])
    inventory = next(row for row in event.resources if row.id == projector)
    segments = capacity_segments(inventory, as_utc(event.starts_at), as_utc(event.ends_at), closures)
    assert [units for _, _, units in segments] == [2, 1, 2]
    activities = {row["code"]: row for row in baseline["activities"]}

    def plan(first, second, capacity=closures):
        return solve_schedule(event, PlanningIntent(constraints=[
            {"activity_id": activities[key]["id"], "fixed_start": at(clock)}
            for key, clock in (("DEMO-A", first), ("DEMO-B", second))
        ]), LogisticsStrategies(), closures=capacity)

    for first, second in (("09:30", "09:30"), ("11:00", "12:00"), ("13:00", "13:00"), ("10:00", "12:00")):
        assert plan(first, second).status == "FEASIBLE"
    for first, second in (("11:00", "11:00"), ("10:00", "10:00")):
        issue = plan(first, second)
        assert issue.status == "INFEASIBLE" and "only 1 is available" in issue.reason
    complete = closures[0].model_copy(update={
        "starts_at": datetime.fromisoformat(at("09:00")), "ends_at": datetime.fromisoformat(at("17:00")),
        "unavailable_quantity": 2,
    })
    issue = solve_schedule(event, PlanningIntent(), LogisticsStrategies(), closures=(complete,))
    assert issue.status == "INFEASIBLE" and "throughout the event" in issue.reason
    assert snapshot() == baseline

    incident = client.post(root + "/incidents", headers=manager_headers, json={"raw_text": "The equipment allocation needs review."}).json()
    incident_path = f"/api/v1/incidents/{incident['id']}"
    assert client.post(incident_path + "/interpret", headers=manager_headers).status_code == 200
    facts = IncidentFacts(type="EQUIPMENT_UNAVAILABLE", unavailability=closures[0]).model_dump(mode="json")
    version = baseline["event"]["version"]
    invalid = {**facts, "unavailability": {**facts["unavailability"], "unavailable_quantity": 3}}
    assert client.post(incident_path + "/confirm", headers=manager_headers, json={"base_version": version, "facts": invalid}).status_code == 422
    confirmed = client.post(incident_path + "/confirm", headers=manager_headers, json={"base_version": version, "facts": facts})
    assert confirmed.status_code == 200, confirmed.text
    generated = client.post(incident_path + "/generate", headers=manager_headers)
    assert generated.status_code == 200, generated.text
    proposals = generated.json()["proposals"]
    assert proposals and snapshot() == baseline
    for proposal in proposals:
        assert all(sum(row["units"] for row in change.get("assignments", [])) <= 1 for change in proposal["changes"])
    approval_path = f"/api/v1/proposals/{proposals[0]['id']}/approve"
    approval = client.post(approval_path, headers=manager_headers, json={"base_version": version})
    assert approval.status_code == 200, approval.text
    assert client.post(approval_path, headers=manager_headers, json={"base_version": version}).status_code == 409
    current = snapshot()
    equipment = next(row for row in current["resources"] if row["id"] == projector)
    assert equipment["quantity"] == 2 and equipment["outages"][0]["unavailable_quantity"] == 1
    assert [part[2] for part in equipment["effective_capacity"]] == [2, 1, 2]
    assert current["validation"]["feasible"]
    assert client.get(incident_path, headers=manager_headers).json()["status"] == IncidentStatus.RESOLVED
    restored = client.post(f"{root}/resources/{projector}/outages/{incident['id']}/restore",
                           headers={**manager_headers, "If-Match": str(version + 1)})
    assert restored.status_code == 200, restored.text
    restored_resource = next(row for row in snapshot()["resources"] if row["id"] == projector)
    assert restored_resource["outages"][0]["restored_at"] and restored_resource["quantity"] == 2
    assert [part[2] for part in restored_resource["effective_capacity"]] == [2]
    history = client.get(root + "/history", headers=manager_headers).json()
    assert [row["incident_id"] for row in history[:2]] == [incident["id"]] * 2
    assert any(item.get("decision", {}).get("impact") for item in history[1]["diff"])


def test_review_uses_specific_missing_fields_and_canonical_locks(client, db_session, manager_headers):
    _, event_id, snapshot, projector = equipment_event(client, manager_headers)
    event = load_event(db_session, event_id)
    rows = snapshot()["activities"]
    activity = rows[0]
    report = IncidentExtraction(type="SPEAKER_DELAY", clarification_questions=[
        "Which speaker?", "What activity is delayed?", "How many minutes of delay?",
    ])
    context = event_context(event)
    facts = ground_incident(event, report, context)
    assert facts_problems(event, facts) == [
        "Which activity is affected by the speaker delay?", "How many minutes late will the speaker arrive?",
    ]
    report.activity_id = activity["id"]
    report.delay_minutes = 45
    facts = ground_incident(event, report, context)
    assert facts_problems(event, facts) == []
    outage = IncidentExtraction.model_validate({"type": "EQUIPMENT_UNAVAILABLE",
        "unavailability": {"resource_id": projector, "starts_at": "10:30", "ends_at": "13:00"},
        "planning_rules": {"constraints": [{"activity_id": activity["id"], "preserve": True,
            "fixed_start": activity["starts_at"], "fixed_end": activity["ends_at"], "room_id": activity["room_id"]}]}})
    facts = ground_incident(event, outage, context)
    assert facts.preserve_activity_ids == [activity["id"]] and not facts.planning_rules.constraints
    assert facts_problems(event, facts) == ["How many units of Portable Projector are unavailable? The inventory contains 2 units."]


def test_fixed_gap_reports_actual_and_required_minutes(client, db_session, manager_headers):
    _, event_id, snapshot, _ = equipment_event(client, manager_headers)
    event = load_event(db_session, event_id)
    a, b = [row["id"] for row in sorted(snapshot()["activities"], key=lambda row: row["code"])]
    for clock in ("14:55", "15:00", "15:05"):
        intent = PlanningIntent(
            dependencies=[{"predecessor_id": a, "successor_id": b, "minimum_gap_minutes": 15}],
            constraints=[{"activity_id": a, "fixed_start": at("13:45")}, {"activity_id": b, "fixed_start": at(clock)}],
        )
        result = solve_schedule(event, intent, LogisticsStrategies())
        if clock == "14:55":
            assert result.status == "INFEASIBLE"
            assert "gap is 10 minutes" in result.reason and "minimum is 15 minutes" in result.reason and "15:00" in result.reason
        else:
            assert result.status == "FEASIBLE"
            assert ConstraintService().validate_event(event, result.solutions[0]).feasible


def test_draft_windows_preserve_local_source_and_leave_ambiguous_dates_unresolved():
    draft = DraftContent.model_validate({
        "name": "Availability windows", "timezone": "Asia/Jerusalem",
        "local_starts_at": "2027-04-12T09:00", "local_ends_at": "2027-04-12T17:00",
        "resource_placeholders": [{
            "draft_id": kind.lower(), "name": f"{kind} resource", "kind": kind,
            "availability": [{"start": "09:00", "end": "11:00"}, {"start": "13:00", "end": "17:00"}],
        } for kind in ("ROOM", "STAFF", "EQUIPMENT")],
    })
    refresh_draft_checks(draft)
    for resource in draft.resource_placeholders:
        assert [window.start for window in resource.availability] == [
            "2027-04-12T06:00:00+00:00", "2027-04-12T10:00:00+00:00",
        ]
    draft.timezone = "Europe/London"
    draft.starts_at = draft.ends_at = None
    refresh_draft_checks(draft)
    assert all(resource.availability[0].start == "2027-04-12T08:00:00+00:00" for resource in draft.resource_placeholders)
    draft.local_ends_at = datetime(2027, 4, 13, 17)
    draft.ends_at = None
    refresh_draft_checks(draft)
    assert set(draft.availability_questions) == {"room", "staff", "equipment"}
    assert all(resource.availability[0].start == "09:00" for resource in draft.resource_placeholders)


def test_dst_gap_cannot_be_normalized_to_an_invented_instant():
    draft = DraftContent.model_validate({
        "name": "Clock change workshop", "timezone": "Europe/London",
        "local_starts_at": "2027-03-28T00:00", "local_ends_at": "2027-03-28T05:00",
        "resource_placeholders": [{"draft_id": "venue", "name": "Studio", "kind": "ROOM",
                                  "availability": [{"start": "01:30", "end": "03:00"}]}],
    })
    refresh_draft_checks(draft)
    assert "venue" in draft.availability_questions
    assert draft.resource_placeholders[0].availability[0].start == "01:30"


def test_explicit_extra_inventory_is_retained_without_changing_requirements(client, db_session, manager_headers):
    root, event_id, snapshot, projector = equipment_event(client, manager_headers)
    baseline = snapshot()
    a, b = sorted(baseline["activities"], key=lambda row: row["code"])
    updated = client.patch(f"{root}/activities/{a['id']}", headers={
        **manager_headers, "If-Match": str(baseline["event"]["version"]),
    }, json={"assignments": [{"resource_id": projector, "units": 2}]})
    assert updated.status_code == 200, updated.text
    event = load_event(db_session, event_id)
    solver_result = solve_schedule(event, PlanningIntent(constraints=[
        {"activity_id": a["id"], "fixed_start": at("11:00")},
        {"activity_id": b["id"], "fixed_start": at("12:00")},
    ]), LogisticsStrategies(), limit=3)
    assert solver_result.status == "FEASIBLE"
    validator = ConstraintService()
    for changes in solver_result.solutions:
        result, errors = validator.apply_changes(validator.snapshot(event), changes)
        assert validator.validate_snapshot(result, errors).feasible
        assert result.activities[a["id"]].assignments[0].units == 2
        assert result.activities[a["id"]].resource_requirements[0].units == 1


def test_two_required_units_respect_setup_and_teardown_at_outage_boundaries(client, db_session, manager_headers):
    root, event_id, snapshot, projector = equipment_event(client, manager_headers)
    baseline = snapshot()
    a, b = sorted(baseline["activities"], key=lambda row: row["code"])
    updated = client.patch(f"{root}/activities/{a['id']}", headers={
        **manager_headers, "If-Match": str(baseline["event"]["version"]),
    }, json={
        "setup_minutes": 10, "teardown_minutes": 10,
        "assignments": [{"resource_id": projector, "units": 2}],
        "resource_requirements": [{"kind": "EQUIPMENT", "capability": "Portable Projector", "units": 2}],
    })
    assert updated.status_code == 200, updated.text
    event = load_event(db_session, event_id)
    closure = Unavailability(resource_id=projector, starts_at=at("11:00"), ends_at=at("12:00"), unavailable_quantity=1)
    validator = ConstraintService()
    with_outage = replace(validator.snapshot(event), closures=(closure,))
    for clock, allowed in (("09:50", True), ("09:51", False), ("12:09", False), ("12:10", True)):
        result = solve_schedule(event, PlanningIntent(constraints=[
            {"activity_id": a["id"], "fixed_start": at(clock)},
            {"activity_id": b["id"], "fixed_start": at("14:00")},
        ]), LogisticsStrategies(), closures=(closure,))
        assert (result.status == "FEASIBLE") == allowed, (clock, result.reason)
        for changes in result.solutions:
            candidate, errors = validator.apply_changes(with_outage, changes)
            assert validator.validate_snapshot(candidate, errors).feasible
            assert candidate.activities[a["id"]].assignments[0].units == 2


def test_numbered_outages_duplicate_distinct_and_restore(client, db_session, manager_headers):
    root, event_id, snapshot, projector = equipment_event(client, manager_headers)

    def approve(number, start, end):
        current = snapshot()
        version = current["event"]["version"]
        recorded = client.post(root + "/incidents", headers=manager_headers, json={"raw_text": f"Projector unit #{number} failed."})
        assert recorded.status_code == 201
        incident_id = recorded.json()["id"]
        path = f"/api/v1/incidents/{incident_id}"
        assert client.post(path + "/interpret", headers=manager_headers).status_code == 200
        facts = {"type": "EQUIPMENT_UNAVAILABLE", "unavailability": {
            "resource_id": projector, "starts_at": at(start), "ends_at": at(end),
            "unavailable_quantity": 1, "unit_numbers": [number],
        }}
        review = client.post(path + "/confirm", headers=manager_headers, json={"base_version": version, "facts": facts})
        if number > 2:
            assert review.status_code == 422
            assert snapshot() == current
            return None
        assert review.status_code == 200, review.text
        generated = client.post(path + "/generate", headers=manager_headers)
        assert generated.status_code == 200, generated.text
        assert snapshot() == current
        proposal = generated.json()["proposals"][0]
        approved = client.post(f"/api/v1/proposals/{proposal['id']}/approve",
                               headers=manager_headers, json={"base_version": version})
        assert approved.status_code == 200, approved.text
        return incident_id

    first = approve(1, "10:30", "13:00")
    duplicate = approve(1, "11:00", "12:00")
    distinct = approve(2, "11:00", "12:00")
    approve(3, "11:00", "12:00")
    after = snapshot()
    resource = next(row for row in after["resources"] if row["id"] == projector)
    assert resource["quantity"] == 2
    assert Counter(row["unit_numbers"][0] for row in resource["outages"]) == {1: 2, 2: 1}
    assert [segment[2] for segment in resource["effective_capacity"]] == [2, 1, 0, 1, 2]
    for number, incident_id, expected in [(0, first, [2, 0, 2]), (1, duplicate, [2, 1, 2]), (2, distinct, [2])]:
        response = client.post(f"{root}/resources/{projector}/outages/{incident_id}/restore",
                               headers={**manager_headers, "If-Match": str(after["event"]["version"] + number)})
        assert response.status_code == 200, response.text
        inventory = next(row for row in snapshot()["resources"] if row["id"] == projector)
        assert [segment[2] for segment in inventory["effective_capacity"]] == expected
        assert len(inventory["outages"]) == 3
    assert ConstraintService().validate_event(load_event(db_session, event_id)).feasible


def test_search_limit_does_not_report_infeasibility(client, db_session, manager_headers):
    _, event_id, _, projector = equipment_event(client, manager_headers)
    event = load_event(db_session, event_id)
    stopped = solve_schedule(event, PlanningIntent(), LogisticsStrategies(), time_limit=0)
    assert stopped.status == "SEARCH_LIMIT"
    assert not stopped.solutions and "before proving feasibility" in stopped.reason
    impossible = solve_schedule(event, PlanningIntent(), LogisticsStrategies(), closures=(
        Unavailability(resource_id=projector, starts_at=at("09:00"), ends_at=at("17:00")),
    ))
    assert impossible.status == "INFEASIBLE" and "throughout the event" in impossible.reason


def test_direct_approval_rejects_isolated_dependency_gap_violation(client, db_session, manager_headers):
    root, event_id, snapshot, _ = equipment_event(client, manager_headers)
    original = snapshot()
    first, last = sorted(original["activities"], key=lambda row: row["code"])
    later = client.patch(f"{root}/activities/{last['id']}", headers={
        **manager_headers, "If-Match": str(original["event"]["version"]),
    }, json={"starts_at": at("12:15"), "ends_at": at("13:15")})
    assert later.status_code == 200, later.text
    event = load_event(db_session, event_id)
    event.planning_rules = {"dependencies": [{
        "predecessor_id": first["id"], "successor_id": last["id"], "minimum_gap_minutes": 15,
    }]}
    preview = Proposal(event_id=event_id, base_version=event.version, kind="schedule", title="Invalid test preview",
                       summary="Fixture", status=ProposalStatus.VALIDATED, validation={"feasible": True},
                       changes=[{"activity_id": last["id"], "starts_at": at("12:10"), "ends_at": at("13:10")}])
    db_session.add(preview)
    db_session.commit()
    baseline = snapshot()
    assert baseline["validation"]["feasible"]
    history = client.get(root + "/history", headers=manager_headers).json()
    rejected = client.post(f"/api/v1/schedule-proposals/{preview.id}/approve", headers=manager_headers,
                           json={"base_version": event.version})
    assert rejected.status_code == 422 and rejected.json()["detail"]["code"] == "INVALID_PROPOSAL"
    assert "at least 15 minutes" in rejected.json()["detail"]["message"]
    assert "proposed gap is 10 minutes" in rejected.json()["detail"]["message"]
    assert snapshot() == baseline
    assert client.get(root + "/history", headers=manager_headers).json() == history


def test_advance_delay_and_absolute_shift_use_independent_minutes():
    first, second = "demo-a", "demo-b"

    def diff(key, before, after):
        return {"activity_id": key, "fields": {"starts_at": {"before": at(before), "after": at(after)}}}

    advances = impact_for_diff([diff(first, "11:00", "09:30"), diff(second, "11:00", "09:30")])
    mixed = impact_for_diff([diff(first, "11:00", "09:30"), diff(second, "11:00", "13:00")])
    keys = ("total_delay_minutes", "total_advance_minutes", "absolute_shift_minutes")
    assert tuple(advances[key] for key in keys) == (0, 180, 180)
    assert tuple(mixed[key] for key in keys) == (120, 90, 210)
