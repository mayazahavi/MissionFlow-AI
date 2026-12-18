import logging
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from sqlalchemy import inspect, text

from alembic import command
from app import config
from app.database import build_engine
from app.main import migration_heads
from app.models import Event, User, UserRole


@pytest.mark.parametrize("previous", [None, "v4_availability"], ids=["fresh", "previous"])
def test_r6_020b_existing_alembic_chain_preserves_disposable_rows(
    tmp_path,
    monkeypatch,
    previous,
    record_property,
    caplog,
):
    target = tmp_path / "round6-migration.db"
    url = f"sqlite:///{target.as_posix()}"
    settings = config.get_settings().model_copy(update={"database_url": url})
    monkeypatch.setattr(config, "get_settings", lambda: settings)
    alembic = Config(
        str(Path(__file__).resolve().parents[1] / "alembic.ini"),
        attributes={"configure_logger": False},
    )
    engine = build_engine(url)
    event_id = str(uuid4())
    try:
        if previous:
            command.upgrade(alembic, previous)
            with engine.begin() as connection:
                uid = str(uuid4())
                connection.execute(
                    User.__table__.insert().values(
                        id=uid,
                        email="qa6-migration@example.com",
                        full_name="QA6 Migration",
                        password_hash="disabled-test-row",
                        role=UserRole.VIEWER,
                        is_active=False,
                    )
                )
                start = datetime(2027, 5, 20, 9, tzinfo=UTC)
                connection.execute(
                    Event.__table__.insert().values(
                        id=event_id,
                        name="QA6 Preserved Event",
                        slug="qa6-preserved",
                        created_by_id=uid,
                        starts_at=start,
                        ends_at=start + timedelta(hours=8),
                        timezone="UTC",
                    )
                )
            record_property("previous_revision", previous)
        command.upgrade(alembic, "head")
        logging.getLogger("missionflow.ai").warning("QA isolated migration left logging intact")
        assert "QA isolated migration left logging intact" in caplog.text
        with engine.connect() as connection:
            assert connection.scalar(text("PRAGMA foreign_keys")) == 1
            assert connection.execute(text("PRAGMA foreign_key_check")).all() == []
            heads = frozenset(connection.scalars(text("SELECT version_num FROM alembic_version")))
            assert heads == migration_heads()
            assert "resource_requirements" in {
                row["name"] for row in inspect(connection).get_columns("activities")
            }
            if previous:
                preserved = connection.execute(
                    text("SELECT name, version, timezone FROM events WHERE id = :id"),
                    {"id": event_id},
                ).one()
                assert tuple(preserved) == ("QA6 Preserved Event", 1, "UTC")
        record_property("head", ",".join(sorted(heads)))
    finally:
        engine.dispose()
