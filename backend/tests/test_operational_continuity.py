from app.ai.contracts import (
    DraftContent,
    INCIDENT_ANALYSIS_VERSION,
    IncidentFacts,
    LogisticsStrategies,
    PlanningIntent,
    Unavailability,
)
from app.ai.draft_merge import merge_draft
from app.models import Incident, IncidentStatus, Proposal, ProposalStatus
from app.schemas import ActivityChange
from app.services.constraints import ConstraintService, impact_for_diff
from app.services.events import load_event
from app.services.schedule_solver import solve_schedule
from tests.test_v4_workflows import register


def make_event(client, headers, *, rules=None):
    payload = {
        "name": "Continuity summit",
        "timezone": "Asia/Jerusalem",
        "starts_at": "2027-02-20T17:00:00+02:00",
        "ends_at": "2027-02-20T21:00:00+02:00",
        "resources": [
            {"name": name, "code": code, "kind": "ROOM", "capacity": 300}
            for code, name in [("MAIN", "Main Hall"), ("ROOM-A", "Room A"), ("ROOM-B", "Room B")]
        ],
        "activities": [
            {"code": code, "title": name, "duration_minutes": 60, "expected_attendance": 100}
            for code, name in [("KEY", "Keynote"), ("PANEL", "Panel"), ("LAB", "Lab")]
        ],
        "planning_rules": rules or {},
    }
    result = client.post("/api/v1/events", json=payload, headers=headers)
    assert result.status_code == 201, result.text
    root = f"/api/v1/events/{result.json()['id']}"
    snapshot = client.get(f"{root}/snapshot", headers=headers).json()
    return (
        root,
        snapshot,
        {row["code"]: row["id"] for row in snapshot["resources"]},
        {row["code"]: row["id"] for row in snapshot["activities"]},
    )


def test_approved_outages_persist_across_incidents_and_isolated_simulation(client, db_session):
    headers = register(client, "continuity@example.com")
    root, snapshot, rooms, activities = make_event(client, headers)
    owner = load_event(db_session, snapshot["event"]["id"]).created_by_id
    version = snapshot["event"]["version"]
    for code, room, start, end in [
        ("KEY", "MAIN", "17:30", "18:30"),
        ("PANEL", "ROOM-A", "19:00", "20:00"),
        ("LAB", "ROOM-B", "19:00", "20:00"),
    ]:
        response = client.patch(
            f"{root}/activities/{activities[code]}",
            headers={**headers, "If-Match": str(version)},
            json={
                "room_id": rooms[room],
                "starts_at": f"2027-02-20T{start}:00+02:00",
                "ends_at": f"2027-02-20T{end}:00+02:00",
            },
        )
        assert response.status_code == 200, response.text
        version += 1

    def approve_outage(room, start, end):
        version = client.get(f"{root}/snapshot", headers=headers).json()["event"]["version"]
        facts = IncidentFacts(
            type="ROOM_UNAVAILABLE",
            unavailability=Unavailability(
                resource_id=rooms[room],
                starts_at=f"2027-02-20T{start}:00+02:00",
                ends_at=f"2027-02-20T{end}:00+02:00",
            ),
        ).model_dump(mode="json")
        incident = Incident(
            event_id=snapshot["event"]["id"],
            reported_by_id=owner,
            raw_text=f"{room} outage",
            status=IncidentStatus.CONFIRMED,
            interpretation={**facts, "_analysis_version": INCIDENT_ANALYSIS_VERSION},
            confirmed_facts=facts,
            interpretation_version=version,
        )
        db_session.add(incident)
        db_session.commit()
        response = client.post(f"/api/v1/incidents/{incident.id}/generate", headers=headers)
        assert response.status_code == 200 and response.json()["proposals"], response.text
        proposal = response.json()["proposals"][0]
        result = client.post(
            f"/api/v1/proposals/{proposal['id']}/approve",
            json={"base_version": version},
            headers=headers,
        )
        assert result.status_code == 200, result.text
        return incident.id

    first = approve_outage("MAIN", "17:00", "19:00")
    approve_outage("ROOM-A", "17:30", "20:00")
    baseline = client.get(f"{root}/snapshot", headers=headers).json()
    assert baseline["validation"]["feasible"]
    assert sum(len(row["outages"]) for row in baseline["resources"]) == 2

    # An outdated validity flag cannot bypass the authoritative approved outages.
    seeded_preview = Proposal(
        event_id=baseline["event"]["id"], base_version=baseline["event"]["version"],
        kind="schedule", title="Invalid outage booking", summary="Fixture",
        status=ProposalStatus.VALIDATED, validation={"feasible": True},
        changes=[{"activity_id": activities["KEY"], "room_id": rooms["MAIN"],
                  "starts_at": "2027-02-20T17:30:00+02:00", "ends_at": "2027-02-20T18:30:00+02:00"}],
    )
    db_session.add(seeded_preview)
    db_session.commit()
    invalid = ConstraintService().validate_event(
        load_event(db_session, baseline["event"]["id"]),
        [ActivityChange.model_validate(change) for change in seeded_preview.changes],
    )
    assert any(issue.code == "RESOURCE_OUTAGE" and rooms["MAIN"] in issue.resource_ids for issue in invalid.violations)
    history = client.get(f"{root}/history", headers=headers).json()
    rejected = client.post(f"/api/v1/schedule-proposals/{seeded_preview.id}/approve", headers=headers,
                           json={"base_version": baseline["event"]["version"]})
    assert rejected.status_code == 422 and rejected.json()["detail"]["code"] == "INVALID_PROPOSAL"
    assert "Main Hall during an approved outage" in rejected.json()["detail"]["message"]
    assert client.get(f"{root}/snapshot", headers=headers).json() == baseline
    assert client.get(f"{root}/history", headers=headers).json() == history

    third = {
        "resource_id": rooms["ROOM-B"],
        "starts_at": "2027-02-20T17:30:00+02:00",
        "ends_at": "2027-02-20T18:45:00+02:00",
    }
    simulation = client.post(
        f"{root}/simulate",
        headers=headers,
        json={
            "base_version": baseline["event"]["version"],
            "hypothesis": {"unavailability": [third]},
        },
    )
    assert simulation.status_code == 200, simulation.text
    event = load_event(db_session, snapshot["event"]["id"])
    engine = ConstraintService()
    alternatives = simulation.json()["alternatives"]
    assert alternatives
    for alternative in alternatives:
        changes = [
            ActivityChange(
                activity_id=row["activity_id"],
                **{key: diff["after"] for key, diff in row["fields"].items()},
            )
            for row in alternative
        ]
        assert engine.validate_event(event, changes).feasible
    assert client.get(f"{root}/snapshot", headers=headers).json() == baseline

    version = baseline["event"]["version"]
    restored = client.post(
        f"{root}/resources/{rooms['MAIN']}/outages/{first}/restore",
        headers={**headers, "If-Match": str(version)},
    )
    assert restored.status_code == 200 and restored.json()["outages"][0]["restored_at"]
    assert client.get(f"{root}/history", headers=headers).json()[0]["action"] == "RESOURCE_RESTORED"
    assert client.get(f"/api/v1/incidents/{first}", headers=headers).json()["status"] == "RESOLVED"


def test_saved_order_and_audience_rules_apply_to_solver_and_validator(client, db_session):
    headers = register(client, "rules@example.com")
    root, snapshot, rooms, activities = make_event(
        client,
        headers,
        rules={
            "dependencies": [{"predecessor_id": "KEY", "successor_id": "LAB"}],
            "exclusive_activity_ids": ["PANEL"],
        },
    )
    event = load_event(db_session, snapshot["event"]["id"])
    result = solve_schedule(event, PlanningIntent(), LogisticsStrategies())
    assert result.solutions, result.reason
    changes = {row.activity_id: row for row in result.solutions[0]}
    assert changes[activities["KEY"]].ends_at <= changes[activities["LAB"]].starts_at
    panel = changes[activities["PANEL"]]
    assert all(
        row.ends_at <= panel.starts_at or row.starts_at >= panel.ends_at
        for row in changes.values()
        if row is not panel
    )
    forced = [
        ActivityChange(
            activity_id=activities["KEY"],
            starts_at="2027-02-20T15:00:00Z",
            ends_at="2027-02-20T16:00:00Z",
            room_id=rooms["MAIN"],
        ),
        ActivityChange(
            activity_id=activities["PANEL"],
            starts_at="2027-02-20T15:30:00Z",
            ends_at="2027-02-20T16:30:00Z",
            room_id=rooms["ROOM-A"],
        ),
        ActivityChange(
            activity_id=activities["LAB"],
            starts_at="2027-02-20T16:00:00Z",
            ends_at="2027-02-20T17:00:00Z",
            room_id=rooms["ROOM-B"],
        ),
    ]
    assert "ACTIVITY_OVERLAP" in {
        row.code for row in ConstraintService().validate_event(event, forced).violations
    }


def test_draft_merge_updates_renamed_rows_preserves_rules_and_maps_features():
    draft = merge_draft(
        DraftContent.model_validate(
            {
                "venue": "Tel Aviv",
                "activities": [
                    {"draft_id": "opening", "title": "Opening Keynote"},
                    {"draft_id": "lab1", "title": "Technical Workshop 1"},
                    {"draft_id": "lab2", "title": "Technical Workshop 2"},
                ],
                "planning_rules": {
                    "dependencies": [{"predecessor_id": "opening", "successor_id": "lab1"}]
                },
            }
        ),
        None,
        None,
    )
    enriched = merge_draft(
        DraftContent.model_validate(
            {
                "venue": "Tel Aviv Convention Center",
                "description": "Hands-on technology conference",
                "activities": [
                    {"title": "Workshop 1", "duration_minutes": 60},
                    {"title": "Workshop 2", "duration_minutes": 45},
                ],
                "resource_placeholders": [
                    {"name": "Main Hall", "kind": "ROOM", "capabilities": ["Wi-Fi"]},
                    {"name": "Jordan", "kind": "STAFF", "roles": ["Technician"]},
                ],
            }
        ),
        draft,
        draft,
    )
    assert len(enriched.activities) == 3 and [row.draft_id for row in enriched.activities] == [
        row.draft_id for row in draft.activities
    ]
    assert (
        enriched.activities[1].duration_minutes == 60
        and enriched.venue == "Tel Aviv Convention Center"
    )
    assert enriched.planning_rules.dependencies == draft.planning_rules.dependencies
    assert enriched.resource_placeholders[0].capabilities == [
        "Wi-Fi"
    ] and enriched.resource_placeholders[1].roles == ["Technician"]


def test_disruption_penalizes_advancing_as_well_as_delaying():
    start = "2027-02-20T17:30:00Z"
    total = impact_for_diff(
        [
            {
                "activity_id": "key",
                "fields": {"starts_at": {"before": start, "after": "2027-02-20T17:20:00Z"}},
            }
        ]
    )
    assert total["total_advance_minutes"] == 10 and total["absolute_shift_minutes"] == 10
    assert total["disruption_score"] > 40


def test_rejected_schedule_preview_cannot_apply_and_does_not_change_event(client):
    headers = register(client, "reject-preview@example.com")
    root, snapshot, _, _ = make_event(client, headers)
    planned = client.post(
        f"{root}/schedule/plan",
        headers={**headers, "If-Match": "1"},
        json={"text": "Set the times and rooms automatically."},
    )
    assert planned.status_code == 200
    proposal = planned.json()["proposals"][0]
    rejected = client.post(f"/api/v1/proposals/{proposal['id']}/reject", headers=headers)
    assert rejected.status_code == 200 and rejected.json()["status"] == "REJECTED"
    approval = client.post(
        f"/api/v1/schedule-proposals/{proposal['id']}/approve",
        headers=headers,
        json={"base_version": 1},
    )
    assert approval.status_code in {409, 422}
    assert client.get(f"{root}/snapshot", headers=headers).json() == snapshot
