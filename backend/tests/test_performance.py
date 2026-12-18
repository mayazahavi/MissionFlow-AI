from __future__ import annotations

import json
import statistics
import time

from sqlalchemy.orm import Session

from app.models import Activity
from app.scripts.seed import at, seed_id
from app.services.constraints import ConstraintService
from app.services.events import load_event


def test_validation_p95_under_one_second(db_session: Session, record_property) -> None:
    event_id = seed_id("event:nova")
    event = load_event(db_session, event_id)
    room = next(item for item in event.resources if item.code == "ROOM-A")
    event.activities.extend(
        Activity(
            code=f"PERF-{minute}",
            title=f"Validation fixture {minute}",
            starts_at=at(16, minute),
            ends_at=at(16, minute + 10),
            room_id=room.id,
            expected_attendance=50,
        )
        for minute in (15, 30, 45)
    )
    db_session.flush()
    assert len(event.activities) == 25
    service = ConstraintService()
    for name in ("warm", "cold"):
        durations = []
        for _ in range(100):
            started = time.perf_counter()
            if name == "cold":
                db_session.expire_all()
                event = load_event(db_session, event_id)
            result = service.validate_event(event)
            durations.append(time.perf_counter() - started)
            assert result.feasible, result
        p95 = statistics.quantiles(durations, n=100)[94]
        record_property(f"perf01_{name}_seconds", json.dumps(durations))
        print(f"PERF-01 {name}, 25 activities, 100 runs, p95={p95:.6f}s")
        assert p95 < 1.0
    later = next(item for item in event.activities if item.code == "PERF-30")
    earlier = next(item for item in event.activities if item.code == "PERF-15")
    later.starts_at, later.ends_at = earlier.starts_at, earlier.ends_at
    invalid_started = time.perf_counter()
    invalid = service.validate_event(event)
    record_property("perf01_invalid_seconds", time.perf_counter() - invalid_started)
    assert not invalid.feasible
    assert any(item.code == "ROOM_OVERLAP" for item in invalid.violations)
