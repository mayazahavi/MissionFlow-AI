"""Reserve one paced hosted Gemini case, record real database charges, and close the AI gate."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4
from zoneinfo import ZoneInfo

import psycopg
from psycopg.rows import dict_row

from tests.run_round6_live import response_cooldown, save

CASE_LIMITS = {"A": 3, "B": 5, "C": 8, "D": 5}
ROUND_CAP = 24
AI_LOCK = 761400702


def verify_origin(value: str) -> None:
    url = urlsplit(value)
    if url.scheme != "https" or not url.hostname or not url.hostname.endswith(".onrender.com"):
        raise ValueError("Use the verified hosted Render HTTPS origin.")
    if value != f"https://{url.hostname}":
        raise ValueError("Use an exact origin without a path, port or credentials.")


def read_charge(db, started_at):
    return db.execute(
        "SELECT count(*) AS count FROM operational_attempts WHERE scope='ai' AND occurred_at >= %s",
        (started_at,),
    ).fetchone()["count"]


def gate(db, enabled):
    with db.transaction():
        db.execute("SELECT pg_advisory_xact_lock(%s)", (AI_LOCK,))
        db.execute("UPDATE ai_control SET enabled = %s WHERE id = 'global'", (enabled,))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", choices=CASE_LIMITS)
    parser.add_argument("--web", required=True)
    parser.add_argument("--api", required=True)
    parser.add_argument("--database-uri-file", type=Path, required=True)
    parser.add_argument("--confirm-free-budget", action="store_true", required=True)
    args = parser.parse_args()
    verify_origin(args.web)
    verify_origin(args.api)
    if args.web == args.api:
        parser.error("Distinct verified web and API origins required.")
    backend = Path.cwd().resolve()
    data = backend / "data"
    frontend = backend.parent / "frontend"
    if not (frontend / "playwright.round7.config.ts").is_file():
        parser.error("Run from the backend directory.")
    private = data / "round7-release-private"
    uri_file = args.database_uri_file.resolve(strict=True)
    if uri_file.parent != private.resolve():
        parser.error("Use only the dedicated private Round 7 URI file.")
    uri = uri_file.read_text(encoding="utf-8").strip()
    host = urlsplit(uri).hostname or ""
    if not host.endswith(".neon.tech") or "sslmode=require" not in uri:
        parser.error("Requires the dedicated direct TLS Neon URI.")

    ledger = data / "round7-hosted-gemini-ledger.json"
    lock = data / "round7-hosted-gemini-launch.lock"
    try:
        with lock.open("x", encoding="utf-8") as handle:
            handle.write(str(os.getpid()))
    except FileExistsError:
        parser.error("Another hosted batch is active or requires reconciliation.")
    try:
        entries = json.loads(ledger.read_text("utf-8")) if ledger.exists() else []
        if any(row["status"] == "STARTED" for row in entries):
            parser.error("Reconcile the interrupted reservation before any further dispatch.")
        if any(row["case"] == args.case and row["status"] == "PASSED" for row in entries):
            parser.error("This case has already passed.")
        if any(attempt["status"] in {"AI_QUOTA", "AI_RATE_LIMIT"}
               for row in entries for attempt in row.get("attempts", [])):
            parser.error("A prior provider or local quota rejection stopped the live run.")
        allowance = CASE_LIMITS[args.case]
        if sum(row["charged"] for row in entries) + allowance > ROUND_CAP:
            parser.error("Remaining cumulative allowance cannot cover this case.")
        now = datetime.now(UTC)
        if entries and (now - datetime.fromisoformat(entries[-1]["ended_at"])).total_seconds() < entries[-1]["cooldown_seconds"]:
            parser.error("The previous live batch cooldown is still active.")
        pacific = ZoneInfo("America/Los_Angeles")
        if now.astimezone(pacific).date() != (now + timedelta(minutes=5)).astimezone(pacific).date():
            parser.error("Wait for the Pacific day boundary before starting a batch.")

        run = f"live-{args.case.lower()}-{uuid4().hex[:10]}"
        report = frontend / "test-results" / f"round7-{run}.json"
        with psycopg.connect(uri, row_factory=dict_row, autocommit=True, connect_timeout=15) as db:
            identity = db.execute("SELECT current_database() AS db, current_user AS role").fetchone()
            if identity != {"db": "missionflow", "role": "missionflow_owner"} or not db.pgconn.ssl_in_use:
                parser.error("Unexpected database identity or TLS state.")
            if db.execute("SELECT enabled FROM ai_control WHERE id='global'").fetchone()["enabled"]:
                parser.error("Close the global AI gate before reserving a dedicated test batch.")
            started_at = db.execute("SELECT clock_timestamp() AS now").fetchone()["now"]
            previous_charges = read_charge(db, started_at - timedelta(seconds=65))
            if previous_charges:
                parser.error("Recent shared AI traffic detected; respect the cooldown.")
            reserve = {
                "case": args.case, "status": "STARTED", "reserved": allowance, "charged": allowance,
                "started_at": started_at.isoformat(), "report": str(report.relative_to(backend.parent)),
                "cooldown_seconds": 65,
            }
            entries.append(reserve)
            save(ledger, entries)
            print(f"Reserved {allowance} attempts for R7-015{args.case}.", flush=True)
            env = {
                **os.environ, "MISSIONFLOW_E2E_ROUND7": "1", "MISSIONFLOW_E2E_HOSTED_LIVE": "1",
                "MISSIONFLOW_E2E_PROVIDER_MODE": "gemini", "MISSIONFLOW_E2E_HOSTED_WEB": args.web,
                "MISSIONFLOW_E2E_HOSTED_API": args.api, "MISSIONFLOW_E2E_REPORT_SUFFIX": run,
                "PLAYWRIGHT_BROWSERS_PATH": str(data / "round6-browsers"),
            }
            command = ["node", "node_modules/@playwright/test/cli.js", "test", "--config",
                       "playwright.round7.config.ts", "--grep", f"R6-021{args.case}", "--output", f"test-results/round7-{run}"]
            gate(db, True)
            try:
                process = subprocess.run(command, cwd=frontend, env=env, check=False, timeout=240)
            finally:
                gate(db, False)
            attempts = db.execute(
                "SELECT request_id, role, model, status, duration_ms, input_tokens, output_tokens, created_at "
                "FROM ai_executions WHERE provider='gemini' AND created_at >= %s ORDER BY created_at, id",
                (started_at,),
            ).fetchall()
            for item in attempts:
                item["created_at"] = item["created_at"].isoformat()
            charged = read_charge(db, started_at)
            accepted = process.returncode == 0 and report.is_file() and 0 < charged <= allowance and any(
                item["status"] == "ok" and item["model"] == "gemini-3.5-flash-lite" for item in attempts
            )
            reserve.update(status="PASSED" if accepted else "FAILED", charged=max(charged, 0 if accepted else allowance),
                           actual_reservations=charged, ended_at=datetime.now(UTC).isoformat(), attempts=attempts,
                           exit_code=process.returncode, cooldown_seconds=response_cooldown(report) if report.is_file() else 65)
            save(ledger, entries)
            return 0 if accepted else 1
    finally:
        lock.unlink(missing_ok=True)


if __name__ == "__main__":
    # Do not print stack traces that could contain server configuration.
    try:
        raise SystemExit(main())
    except Exception as error:
        print(f"Hosted Gemini batch stopped: {type(error).__name__}")
        raise SystemExit(1) from None
