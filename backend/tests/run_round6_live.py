"""Reserve a bounded Gemini allocation and run one synthetic browser case."""

import argparse
import base64
import json
import os
import sqlite3
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo


def save(path: Path, entries):
    temporary = path.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8") as handle:
        json.dump(entries, handle, ensure_ascii=False, indent=2)
        handle.flush()
        os.fsync(handle.fileno())
    temporary.replace(path)


def response_cooldown(report: Path) -> int:
    """Read only Retry-After from the test's allowlisted request attachments."""
    payload = json.loads(report.read_text(encoding="utf-8"))
    suites = list(payload.get("suites", []))
    cooldown = 65
    while suites:
        suite = suites.pop()
        suites.extend(suite.get("suites", []))
        for spec in suite.get("specs", []):
            for test in spec.get("tests", []):
                for result in test.get("results", []):
                    for attachment in result.get("attachments", []):
                        if not attachment["name"].startswith("request-") or not attachment.get(
                            "body"
                        ):
                            continue
                        metadata = json.loads(base64.b64decode(attachment["body"]))
                        retry_after = metadata.get("retryAfter") or ""
                        if retry_after.isascii() and retry_after.isdecimal():
                            cooldown = max(cooldown, int(retry_after))
    return cooldown


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", choices=list("ABCD"))
    parser.add_argument(
        "--round-cap",
        type=int,
        choices=(24, 38),
        default=24,
        help="Use 38 only with the recorded owner's free-tier authorization.",
    )
    args = parser.parse_args()
    allowances = {"A": 3, "B": 5, "C": 8, "D": 5}
    backend = Path.cwd().resolve()
    if (
        not (backend / "alembic.ini").is_file()
        or not (backend.parent / "frontend" / "playwright.config.ts").is_file()
    ):
        parser.error("Run from the backend directory.")
    frontend = backend.parent / "frontend"
    data = backend / "data"
    ledger = data / "round6-gemini-ledger.json"
    lock = data / "round6-gemini-launch.lock"
    try:
        with lock.open("x", encoding="utf-8") as handle:
            handle.write(str(os.getpid()))
    except FileExistsError:
        parser.error("Another Round 6 load or Gemini batch is active or needs reconciliation.")
    try:
        entries = json.loads(ledger.read_text("utf-8")) if ledger.exists() else []
        if any(entry["status"] == "STARTED" for entry in entries):
            parser.error(
                "An interrupted allocation is retained. Reconcile it before another request."
            )
        if any(entry["case"] == args.case and entry["status"] == "PASSED" for entry in entries):
            parser.error("This live case has already passed.")
        if any(
            attempt["status"] in {"AI_QUOTA", "AI_RATE_LIMIT"}
            for entry in entries
            for attempt in entry.get("attempts", [])
        ):
            parser.error(
                "The provider or configured budget reported a limit. "
                "No further live cases may be dispatched."
            )
        used = sum(entry["charged"] for entry in entries)
        allowance = min(allowances[args.case], args.round_cap - used)
        if allowance < allowances[args.case]:
            parser.error("Round 6 live allowance cannot cover the next case.")
        now = datetime.now(UTC)
        if entries:
            previous = entries[-1]
            elapsed = (now - datetime.fromisoformat(previous["ended_at"])).total_seconds()
            if elapsed < previous.get("cooldown_seconds", 65):
                parser.error("The previous provider batch's cooldown is still active.")

        run = f"live-{args.case.lower()}-{uuid4().hex[:10]}"
        database = data / f"missionflow-playwright-round6-chromium-{run}.db"
        report = frontend / "test-results" / f"round6-chromium-gemini-{run}.json"
        cwd = backend.parent
        reserve = {
            "case": args.case,
            "status": "STARTED",
            "charged": allowance,
            "reserved": allowance,
            "cumulative_cap": args.round_cap,
            "started_at": now.isoformat(),
            "pacific_day": now.astimezone(ZoneInfo("America/Los_Angeles")).date().isoformat(),
            "database": database.relative_to(cwd).as_posix(),
            "report": report.relative_to(cwd).as_posix(),
        }
        entries.append(reserve)
        save(ledger, entries)
        print(f"Reserved {allowance} provider attempts for R6-021{args.case}.", flush=True)
        command = [
            "node",
            "node_modules/@playwright/test/cli.js",
            "test",
            "e2e/qa-round6-live.spec.ts",
            "--project",
            "chromium",
            "--grep",
            f"R6-021{args.case}",
            "--output",
            f"test-results/round6-{run}",
        ]
        env = {
            **os.environ,
            "MISSIONFLOW_E2E_ROUND6": "1",
            "MISSIONFLOW_E2E_ENGINE": "chromium",
            "MISSIONFLOW_E2E_PROVIDER_MODE": "gemini",
            "MISSIONFLOW_E2E_LIVE_CAP": str(allowance),
            "MISSIONFLOW_E2E_DATABASE_PATH": str(database),
            "MISSIONFLOW_E2E_REPORT_SUFFIX": run,
            "MISSIONFLOW_BACKEND_PYTHON": sys.executable,
            "PLAYWRIGHT_BROWSERS_PATH": str(data / "round6-browsers"),
            **{f"MISSIONFLOW_E2E_ROUND{number}": "0" for number in (3, 4, 5)},
        }
        process = subprocess.run(command, cwd=frontend, env=env, check=False)
        with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as db:
            db.row_factory = sqlite3.Row
            rows = [
                dict(row)
                for row in db.execute(
                    "SELECT request_id, role, model, status, duration_ms, input_tokens, "
                    "output_tokens, created_at FROM ai_executions "
                    "WHERE provider = ? ORDER BY rowid",
                    ("gemini",),
                )
            ]
        accepted = (
            process.returncode == 0
            and report.is_file()
            and any(row["status"] == "ok" for row in rows)
        )
        reserve.update(
            status="PASSED" if accepted else "FAILED",
            charged=len(rows) if accepted else allowance,
            exit_code=process.returncode,
            ended_at=datetime.now(UTC).isoformat(),
            attempts=rows,
            cooldown_seconds=response_cooldown(report) if report.is_file() else 65,
        )
        save(ledger, entries)
        return 0 if accepted else 1
    finally:
        lock.unlink(missing_ok=True)


if __name__ == "__main__":
    raise SystemExit(main())
