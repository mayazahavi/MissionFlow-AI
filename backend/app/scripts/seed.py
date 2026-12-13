from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import Base, SessionLocal, engine
from app.models import (
    Activity,
    ActivityDependency,
    Assignment,
    Event,
    EventStatus,
    Resource,
    ResourceKind,
    User,
    UserRole,
    Venue,
)
from app.security import hash_password

SEED_NAMESPACE = uuid.UUID("cce188ba-f36f-43b4-aa0f-7334a063fcbd")


def seed_id(value: str) -> str:
    return str(uuid.uuid5(SEED_NAMESPACE, value))


def at(hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 12, 3, hour, minute, tzinfo=UTC)


def seed_database(db: Session) -> Event:
    manager = db.scalar(select(User).where(User.email == "manager@missionflow.ai"))
    if manager is None:
        manager = User(
            id=seed_id("user:manager"),
            email="manager@missionflow.ai",
            full_name="Maya Chen",
            password_hash=hash_password("MissionFlowDemo!"),
            role=UserRole.MANAGER,
        )
        db.add(manager)
    viewer = db.scalar(select(User).where(User.email == "viewer@missionflow.ai"))
    if viewer is None:
        db.add(
            User(
                id=seed_id("user:viewer"),
                email="viewer@missionflow.ai",
                full_name="Noah Williams",
                password_hash=hash_password("MissionFlowView!"),
                role=UserRole.VIEWER,
            )
        )
    db.flush()
    existing = db.scalar(select(Event).where(Event.slug == "nova-tech-summit-2026"))
    if existing is not None:
        db.commit()
        return existing

    event = Event(
        id=seed_id("event:nova"),
        name="NOVA / Tech Summit 2026",
        slug="nova-tech-summit-2026",
        description=(
            "A three-track conference fixture built to demonstrate version-safe incident "
            "recovery, shared resources, and operational dependencies."
        ),
        timezone="Europe/Amsterdam",
        starts_at=at(8),
        ends_at=at(17),
        status=EventStatus.LIVE,
        version=7,
        created_by_id=manager.id,
    )
    venue = Venue(
        id=seed_id("venue:nova-center"),
        name="NOVA Convention Center",
        address="Europaplein 24, Amsterdam",
        notes="Demo venue; all operational data is synthetic.",
    )
    event.venues.append(venue)

    full_day = [{"start": at(7, 30).isoformat(), "end": at(18).isoformat()}]
    rooms = [
        Resource(
            id=seed_id("resource:room-a"),
            code="ROOM-A",
            name="Atlas Hall",
            kind=ResourceKind.ROOM,
            capacity=500,
            quantity=1,
            capabilities=["stage", "av", "livestream", "accessible"],
            availability=full_day,
            venue=venue,
            metadata_json={"floor": "Ground", "zone": "Main stage"},
        ),
        Resource(
            id=seed_id("resource:room-b"),
            code="ROOM-B",
            name="Vector Studio",
            kind=ResourceKind.ROOM,
            capacity=180,
            quantity=1,
            capabilities=["av", "workshop", "accessible"],
            availability=full_day,
            venue=venue,
            metadata_json={"floor": "1", "zone": "Labs"},
        ),
        Resource(
            id=seed_id("resource:room-c"),
            code="ROOM-C",
            name="Horizon Forum",
            kind=ResourceKind.ROOM,
            capacity=450,
            quantity=1,
            capabilities=["stage", "av", "livestream", "accessible"],
            availability=full_day,
            venue=venue,
            metadata_json={"floor": "2", "zone": "Forum"},
        ),
    ]
    staff_names = [
        ("Elena Park", "Stage manager"),
        ("Samir Haddad", "Lead AV"),
        ("Priya Raman", "Room producer"),
        ("Leo Martins", "Room producer"),
        ("Talia Cohen", "Speaker liaison"),
        ("Jon Bell", "Accessibility lead"),
        ("Aisha Okafor", "Operations"),
        ("Mikkel Sørensen", "Safety coordinator"),
    ]
    staff = [
        Resource(
            id=seed_id(f"resource:staff-{index}"),
            code=f"STAFF-{index:02d}",
            name=name,
            kind=ResourceKind.STAFF,
            quantity=1,
            capabilities=[role.casefold().replace(" ", "_")],
            availability=full_day,
            metadata_json={"role": role},
        )
        for index, (name, role) in enumerate(staff_names, start=1)
    ]
    equipment_specs = [
        ("PROJECTOR", "Laser projectors", 3, ["4k", "hdmi"]),
        ("STREAM", "Streaming kits", 2, ["livestream", "recording"]),
        ("LAV", "Wireless lavalier microphones", 8, ["audio"]),
        ("HANDHELD", "Wireless handheld microphones", 6, ["audio"]),
        ("LAPTOP", "Presenter laptops", 4, ["presentation"]),
        ("ASSIST", "Assistive listening kits", 12, ["accessibility"]),
        ("LIGHT", "Portable stage lighting kits", 2, ["lighting"]),
    ]
    equipment = [
        Resource(
            id=seed_id(f"resource:equipment-{code}"),
            code=f"EQ-{code}",
            name=name,
            kind=ResourceKind.EQUIPMENT,
            quantity=quantity,
            capabilities=capabilities,
            availability=full_day,
            metadata_json={"owner": "NOVA Production"},
        )
        for code, name, quantity, capabilities in equipment_specs
    ]
    event.resources.extend([*rooms, *staff, *equipment])
    room_a, room_b, room_c = rooms

    specs = [
        ("ACT-101", "Doors open & welcome", 8, 15, 8, 45, room_a, 420, False, 0, 0),
        ("ACT-103", "Opening keynote", 9, 0, 10, 0, room_a, 420, False, 15, 10),
        ("ACT-108", "Expert panel: AI at scale", 10, 30, 11, 15, room_a, 320, True, 15, 5),
        ("ACT-110", "Founder fireside", 11, 30, 12, 0, room_a, 280, False, 10, 5),
        ("ACT-112", "Community lunch briefing", 12, 15, 13, 0, room_a, 380, False, 5, 5),
        ("ACT-115", "AI leadership forum", 13, 15, 14, 0, room_a, 340, False, 10, 5),
        ("ACT-118", "The future stack", 14, 15, 15, 0, room_a, 360, False, 10, 5),
        ("ACT-122", "Closing signal", 15, 30, 16, 0, room_a, 430, True, 10, 10),
        ("ACT-102", "Applied AI workshop", 8, 15, 9, 0, room_b, 150, False, 10, 5),
        ("ACT-105", "Responsible AI patterns", 9, 15, 10, 0, room_b, 160, False, 5, 5),
        ("ACT-107", "Production MLOps", 10, 15, 11, 0, room_b, 155, False, 5, 5),
        ("ACT-109", "Designing agent workflows", 11, 15, 12, 0, room_b, 150, False, 5, 5),
        ("ACT-114", "Graph + retrieval systems", 13, 15, 14, 0, room_b, 145, False, 5, 5),
        ("ACT-117", "Engineering for trust", 14, 15, 15, 0, room_b, 170, False, 5, 5),
        ("ACT-120", "Agent operations lab", 15, 15, 16, 0, room_b, 160, False, 5, 5),
        ("ACT-100", "Speaker orientation", 8, 15, 8, 45, room_c, 80, False, 0, 0),
        ("ACT-104", "Partner coffee huddle", 8, 50, 9, 10, room_c, 120, False, 0, 0),
        ("ACT-111", "Founder roundtable", 10, 45, 11, 30, room_c, 200, False, 0, 0),
        ("ACT-113", "Open source community", 11, 45, 12, 30, room_c, 220, False, 5, 0),
        ("ACT-116", "Data contracts clinic", 12, 45, 13, 30, room_c, 210, False, 5, 0),
        ("ACT-119", "Safety review clinic", 13, 45, 14, 30, room_c, 190, False, 5, 0),
        ("ACT-121", "Network & next moves", 15, 0, 16, 0, room_c, 300, False, 5, 5),
    ]
    activities: list[Activity] = []
    for (
        code,
        title,
        start_hour,
        start_minute,
        end_hour,
        end_minute,
        room,
        attendance,
        locked,
        setup,
        teardown,
    ) in specs:
        activity = Activity(
            id=seed_id(f"activity:{code}"),
            code=code,
            title=title,
            description="Synthetic conference fixture activity.",
            starts_at=at(start_hour, start_minute),
            ends_at=at(end_hour, end_minute),
            room_id=room.id,
            expected_attendance=attendance,
            priority=5 if code in {"ACT-103", "ACT-108", "ACT-122"} else 3,
            locked=locked,
            setup_minutes=setup,
            teardown_minutes=teardown,
            required_capabilities=["stage", "av"] if room == room_a else ["av"],
        )
        activities.append(activity)
    event.activities.extend(activities)
    by_code = {item.code: item for item in activities}

    assignments = {
        "ACT-103": [
            (staff[0], 1, "Stage manager"),
            (staff[1], 1, "Lead AV"),
            (equipment[0], 1, "Projection"),
            (equipment[1], 1, "Stream"),
        ],
        "ACT-108": [
            (staff[0], 1, "Stage manager"),
            (staff[4], 1, "Speaker liaison"),
            (equipment[2], 4, "Panel audio"),
        ],
        "ACT-102": [
            (staff[2], 1, "Producer"),
            (equipment[0], 1, "Projection"),
            (equipment[4], 1, "Demo"),
        ],
        "ACT-105": [(staff[2], 1, "Producer"), (equipment[0], 1, "Projection")],
        "ACT-107": [(staff[2], 1, "Producer"), (equipment[4], 1, "Demo")],
        "ACT-111": [(staff[3], 1, "Producer"), (equipment[3], 2, "Roundtable audio")],
        "ACT-113": [(staff[3], 1, "Producer"), (equipment[0], 1, "Projection")],
        "ACT-119": [(staff[7], 1, "Safety coordinator"), (equipment[0], 1, "Projection")],
        "ACT-122": [
            (staff[0], 1, "Stage manager"),
            (staff[1], 1, "Lead AV"),
            (equipment[1], 1, "Stream"),
        ],
    }
    for code, items in assignments.items():
        for resource, _, role in items:
            if resource.kind == ResourceKind.STAFF and role:
                metadata = resource.metadata_json or {}
                roles = list(dict.fromkeys([*metadata.get("roles", []), role]))
                resource.metadata_json = {**metadata, "roles": roles}
        by_code[code].assignments = [
            Assignment(resource_id=resource.id, units=units, role=role)
            for resource, units, role in items
        ]

    by_code["ACT-103"].successors.append(
        ActivityDependency(
            id=seed_id("dependency:103-110"),
            event_id=event.id,
            predecessor_id=by_code["ACT-103"].id,
            successor_id=by_code["ACT-110"].id,
            minimum_gap_minutes=15,
        )
    )
    by_code["ACT-105"].successors.append(
        ActivityDependency(
            id=seed_id("dependency:105-107"),
            event_id=event.id,
            predecessor_id=by_code["ACT-105"].id,
            successor_id=by_code["ACT-107"].id,
            minimum_gap_minutes=10,
        )
    )
    db.add(event)
    db.commit()
    return event


def main() -> None:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        event = seed_database(db)
        print(f"Seeded {event.name} ({event.id}) at version {event.version}.")


if __name__ == "__main__":
    main()
