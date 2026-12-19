"""Capture or compare read-only synthetic Round 7 state across a real API restart."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit

import httpx
import psycopg
from psycopg.rows import dict_row

from tests.run_round7_hosted_live import verify_origin


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def capture(api, uri):
    result = {}
    with psycopg.connect(uri, row_factory=dict_row, connect_timeout=15) as db:
        identity = db.execute("SELECT current_database() AS db, current_user AS role").fetchone()
        assert identity == {"db": "missionflow", "role": "missionflow_owner"} and db.pgconn.ssl_in_use
        # Use only specifically named synthetic live-workflow accounts and events.
        rows = db.execute("""
            SELECT e.id, e.name, e.version, u.email FROM events e JOIN users u ON e.created_by_id=u.id
            WHERE u.email LIKE 'qa6-gemini-%@example.com'
              AND e.name IN ('QA7 Gemini Workshop','QA7 Hosted Operations','Equipment Quantity Test')
            ORDER BY e.id
        """).fetchall()
        assert rows, "No verified synthetic live fixtures"
        result["revision"] = db.execute("SELECT version_num FROM alembic_version").fetchone()["version_num"]
        result["gate_enabled"] = db.execute("SELECT enabled FROM ai_control WHERE id='global'").fetchone()["enabled"]
        assert result["gate_enabled"] is False
        result["ai_reservations"] = db.execute("SELECT count(*) AS n FROM operational_attempts WHERE scope='ai'").fetchone()["n"]
        result["ai_executions"] = db.execute("SELECT count(*) AS n FROM ai_executions WHERE provider='gemini'").fetchone()["n"]
        result["events"] = {}
        with httpx.Client(base_url=api, timeout=40) as client:
            assert client.get("/ready").status_code == 200
            for row in rows:
                event_id = row["id"]
                login = client.post("/api/v1/auth/login", json={"email": row["email"], "password": "Round3BrowserFixture123!"})
                assert login.status_code == 200
                headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
                values = {}
                for suffix in ("snapshot", "history", "incidents"):
                    response = client.get(f"/api/v1/events/{event_id}/{suffix}", headers=headers)
                    assert response.status_code == 200
                    values[suffix] = response.json()
                assert values["snapshot"]["event"]["version"] == row["version"]
                table_hashes = {}
                for table in ("venues", "resources", "activities", "activity_dependencies", "incidents", "proposals", "audit_events"):
                    data = db.execute(psycopg.sql.SQL("SELECT * FROM {} WHERE event_id=%s ORDER BY id").format(psycopg.sql.Identifier(table)), (event_id,)).fetchall()
                    table_hashes[table] = {"count": len(data), "sha256": digest(data)}
                assignments = db.execute("SELECT a.* FROM assignments a JOIN activities s ON a.activity_id=s.id WHERE s.event_id=%s ORDER BY a.id", (event_id,)).fetchall()
                table_hashes["assignments"] = {"count": len(assignments), "sha256": digest(assignments)}
                result["events"][event_id] = {"version": row["version"], "name": row["name"],
                    "api": {key: digest(value) for key, value in values.items()}, "db": table_hashes}
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("before", "after"))
    parser.add_argument("--api", required=True)
    args = parser.parse_args()
    verify_origin(args.api)
    uri = Path("data/round7-release-private/database-url.txt").read_text().strip()
    assert (urlsplit(uri).hostname or "").endswith(".neon.tech") and "sslmode=require" in uri
    state = capture(args.api, uri)
    output = Path(f"data/round7-hosted-persistence-{args.mode}.json")
    output.write_text(json.dumps(state, indent=2))
    if args.mode == "after":
        original = json.loads(Path("data/round7-hosted-persistence-before.json").read_text())
        assert state == original, "Synthetic state or AI reservations differ after restart"
    print(f"{args.mode}: {len(state['events'])} synthetic events; {state['ai_reservations']} AI reservations; exact revision {state['revision']}; gate closed")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Persistence verification stopped: {type(error).__name__}")
        raise SystemExit(1) from None
