"""Benchmark legitimate operations on a fresh, owned loopback QA service."""

import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from math import ceil
from pathlib import Path
from time import perf_counter, sleep
from uuid import uuid4

import httpx

PORT = 18026
BASE_URL = f"http://127.0.0.1:{PORT}"
PATTERN = (
    "snapshot",
    "portfolio",
    "history",
    "snapshot",
    "validate",
    "portfolio",
    "history",
    "snapshot",
    "validate",
    "edit",
)


class MeasurementInterrupted(RuntimeError):
    pass


@contextmanager
def keep_host_awake():
    if os.name != "nt":
        yield False
        return
    from ctypes import WinDLL
    from ctypes.wintypes import DWORD

    execution_state = WinDLL("kernel32").SetThreadExecutionState
    execution_state.argtypes = (DWORD,)
    execution_state.restype = DWORD
    continuous, system_required = 0x80000000, 0x00000001
    previous = execution_state(continuous | system_required)
    try:
        yield bool(previous)
    finally:
        if previous:
            execution_state(previous)


@dataclass
class Account:
    event_id: str
    token: str
    portfolio_size: int
    version: int = 1

    @property
    def headers(self):
        return {"Authorization": "Bearer " + self.token}

    @property
    def event_path(self):
        return "/api/v1/events/" + self.event_id


def summary(samples):
    ordered = sorted(samples)
    return (
        {
            "count": len(ordered),
            "p50_ms": ordered[ceil(len(ordered) * 0.50) - 1],
            "p95_ms": ordered[ceil(len(ordered) * 0.95) - 1],
            "p99_ms": ordered[ceil(len(ordered) * 0.99) - 1],
            "max_ms": ordered[-1],
        }
        if ordered
        else {"count": 0}
    )


def fixtures():
    from app.config import get_settings
    from app.database import SessionLocal
    from app.models import Activity, Event, Resource, ResourceKind, User, UserRole
    from app.security import create_access_token, hash_password

    accounts = []
    settings = get_settings()
    assert settings.environment == "test" and settings.ai_provider == "mock"
    assert "missionflow-playwright-round6-load-" in settings.database_url
    secret = hash_password(uuid4().hex)
    start = datetime(2027, 5, 20, 9, tzinfo=UTC)
    with SessionLocal.begin() as db:
        for index in range(20):
            user = User(
                email=f"local-load-{index}@example.com",
                full_name=f"QA6 Owner {index}",
                password_hash=secret,
                role=UserRole.MANAGER,
            )
            db.add(user)
            db.flush()
            count = 20 if index == 0 else 1
            for number in range(count):
                event = Event(
                    name=f"QA6 Load Event {index}-{number}",
                    slug=f"qa6-load-{index}-{number}",
                    created_by_id=user.id,
                    starts_at=start,
                    ends_at=start + timedelta(hours=8),
                    timezone="UTC",
                )
                db.add(event)
                if number:
                    continue
                event.resources = [
                    Resource(
                        name=f"Room {lane}",
                        code=f"ROOM-{lane}",
                        kind=ResourceKind.ROOM,
                        capacity=100,
                    )
                    for lane in range(5)
                ]
                db.flush()
                event.activities = [
                    Activity(
                        title=f"Activity {slot}",
                        code=f"ACT-{slot}",
                        room_id=event.resources[slot % 5].id,
                        starts_at=start + timedelta(minutes=30 * (slot // 5)),
                        ends_at=start + timedelta(minutes=30 * (slot // 5 + 1)),
                        duration_minutes=30,
                        expected_attendance=50,
                    )
                    for slot in range(25)
                ]
                accounts.append(
                    Account(
                        event.id,
                        create_access_token(
                            subject=user.id, role=user.role.value, settings=settings
                        ),
                        count,
                    )
                )
    return accounts


async def operation(client, owner, kind):
    paths = {
        "portfolio": "/api/v1/events",
        "snapshot": owner.event_path + "/snapshot",
        "history": owner.event_path + "/history",
        "validate": owner.event_path + "/activities/validate",
        "edit": owner.event_path,
    }
    started = perf_counter()
    headers = owner.headers
    options = {}
    method = "POST" if kind == "validate" else "GET"
    if kind == "edit":
        method = "PATCH"
        headers = {**headers, "If-Match": str(owner.version)}
        options["json"] = {"description": f"QA6 recorded edit from version {owner.version}"}
    try:
        response = await client.request(method, paths[kind], headers=headers, **options)
    except httpx.HTTPError as error:
        return {
            "kind": kind,
            "error": type(error).__name__,
            "ms": (perf_counter() - started) * 1000,
        }
    server_ms = response.headers.get("X-Process-Time-Ms")
    query_count = response.headers.get("X-QA-Query-Count")
    result = {
        "kind": kind,
        "status": response.status_code,
        "ms": (perf_counter() - started) * 1000,
        "body_bytes": len(response.content),
        "server_ms": float(server_ms) if server_ms is not None else None,
        "query_count": int(query_count) if query_count is not None else None,
    }
    if response.status_code != 200:
        return result
    data = response.json()
    if kind == "portfolio":
        assert len(data) == owner.portfolio_size and owner.event_id in {row["id"] for row in data}
    elif kind == "snapshot":
        assert data["event"]["id"] == owner.event_id and data["event"]["version"] == owner.version
        assert len(data["activities"]) == 25 and data["validation"]["feasible"]
    elif kind == "validate":
        assert data["feasible"]
    elif kind == "edit":
        assert data["id"] == owner.event_id and data["version"] == owner.version + 1
        owner.version = data["version"]
    return result


def process_sample(pid):
    if os.name != "nt":
        return {"status": "native process sampler unavailable"}
    command = (
        f"Get-Process -Id {int(pid)} | "
        "Select-Object CPU,WorkingSet64,PrivateMemorySize64,HandleCount "
        "| ConvertTo-Json -Compress"
    )
    try:
        result = subprocess.run(
            ["powershell", "-NoProfile", "-Command", command],
            capture_output=True,
            text=True,
            check=False,
            timeout=10,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    except subprocess.TimeoutExpired:
        return {"status": "process sampler timed out"}
    return (
        json.loads(result.stdout)
        if result.returncode == 0
        else {"status": "process sample unavailable"}
    )


async def steady(accounts, count, seconds, spacing, pid, report, label):
    started = perf_counter()
    samples = []
    observations = []
    report[label] = {
        "clients": count,
        "seconds": seconds,
        "samples": samples,
        "process": observations,
    }
    stage = report[label]

    async def worker(index):
        async with httpx.AsyncClient(base_url=BASE_URL, timeout=4, trust_env=False) as client:
            cursor = index
            while perf_counter() - started < seconds:
                step = perf_counter()
                sample = await operation(client, accounts[index], PATTERN[cursor % len(PATTERN)])
                sample["elapsed_seconds"] = perf_counter() - started
                samples.append(sample)
                cursor += 1
                if sample["elapsed_seconds"] >= 10 and sample.get("status") != 200:
                    recent = [
                        row
                        for row in samples
                        if row["elapsed_seconds"] >= sample["elapsed_seconds"] - 10
                    ]
                    if sum(row.get("status") != 200 for row in recent) > len(recent) * 0.05:
                        stage["stop_reason"] = (
                            "More than five percent unexpected errors in the last ten seconds."
                        )
                        raise RuntimeError(stage["stop_reason"])
                await asyncio.sleep(max(0, spacing - (perf_counter() - step)))

    async def observe():
        async with httpx.AsyncClient(base_url=BASE_URL, timeout=4, trust_env=False) as client:
            while perf_counter() - started < seconds:
                sample = await asyncio.to_thread(process_sample, pid)
                health_start = perf_counter()
                health = await client.get("/health")
                ready = await client.get("/ready")
                observations.append(
                    {
                        "elapsed_seconds": perf_counter() - started,
                        **sample,
                        "probe_ms": (perf_counter() - health_start) * 1000,
                        "health_status": health.status_code,
                        "ready_status": ready.status_code,
                    }
                )
                assert health.json()["status"] == "ok" and ready.json() == {"status": "ready"}
                assert sample.get("PrivateMemorySize64", 0) < 768 * 1024 * 1024
                await asyncio.sleep(min(15, max(0, seconds - (perf_counter() - started))))

    async def monitor_clock():
        previous = perf_counter()
        while previous - started < seconds:
            await asyncio.sleep(1)
            now = perf_counter()
            gap = now - previous
            if gap > 10:
                stage["interruption_gap_seconds"] = gap
                raise MeasurementInterrupted("The measurement host paused during the workload.")
            previous = now

    try:
        async with asyncio.TaskGroup() as group:
            for user in range(count):
                group.create_task(worker(user))
            group.create_task(observe())
            group.create_task(monitor_clock())
    finally:
        stage["elapsed_seconds"] = perf_counter() - started
    elapsed = perf_counter() - started
    failures = sum(sample.get("status") != 200 for sample in samples)
    reads = summary(
        [row["ms"] for row in samples if row["kind"] in {"portfolio", "snapshot", "history"}]
    )
    report[label].update(
        elapsed_seconds=elapsed,
        unexpected=failures,
        throughput_per_second=len(samples) / elapsed,
        reads=reads,
        all_requests=summary([sample["ms"] for sample in samples]),
    )
    assert failures <= len(samples) * 0.01 and reads["p95_ms"] <= 2000


async def run(mode, accounts, server_pid, report):
    if mode == "bench":
        owner = accounts[0]
        for kind in ("snapshot", "portfolio"):
            cold = []
            for _ in range(10):
                async with httpx.AsyncClient(
                    base_url=BASE_URL, timeout=4, trust_env=False
                ) as client:
                    cold.append(await operation(client, owner, kind))
            report[f"{kind}_cold"] = {"samples": cold, **summary([row["ms"] for row in cold])}
            async with httpx.AsyncClient(base_url=BASE_URL, timeout=4, trust_env=False) as client:
                warm = [await operation(client, owner, kind) for _ in range(50)]
            report[f"{kind}_warm"] = {"samples": warm, **summary([row["ms"] for row in warm])}
            assert all(row.get("status") == 200 for row in cold + warm)
            assert report[f"{kind}_warm"]["p95_ms"] <= 1000
        async with httpx.AsyncClient(base_url=BASE_URL, timeout=4, trust_env=False) as client:
            edits = [await operation(client, owner, "edit") for _ in range(30)]
        report["edits"] = {"samples": edits, **summary([row["ms"] for row in edits])}
        assert all(row.get("status") == 200 for row in edits)
        assert report["edits"]["p95_ms"] <= 2000
    elif mode == "contend":
        await competing_writes(accounts, report)
    elif mode == "mixed":
        for count, duration in ((1, 5), (5, 5), (10, 60), (20, 60)):
            await steady(accounts, count, duration, 0.5, server_pid, report, f"clients_{count}")
    else:
        await steady(accounts, 5, 300, 1, server_pid, report, "five_minute_soak")
        report["idle_start"] = await asyncio.to_thread(process_sample, server_pid)
        await asyncio.sleep(60)
        report["idle_end"] = await asyncio.to_thread(process_sample, server_pid)
    async with httpx.AsyncClient(base_url=BASE_URL, timeout=4, trust_env=False) as client:
        for owner in accounts:
            raw = await client.get(owner.event_path + "/history", headers=owner.headers)
            raw.raise_for_status()
            assert len(raw.json()) == owner.version - 1
            snapshot = await operation(client, owner, "snapshot")
            assert snapshot.get("status") == 200
        report["final_versions"] = [owner.version for owner in accounts]


async def competing_writes(accounts, report):
    owner, other = accounts[:2]
    report["pairs"] = []
    async with httpx.AsyncClient(base_url=BASE_URL, timeout=4, trust_env=False) as client:
        for index in range(10):
            release = asyncio.Event()
            writes = [{"description": f"QA6 valid update {index}-{side}"} for side in (0, 1)]
            expected_version = owner.version
            headers = {**owner.headers, "If-Match": str(expected_version)}

            async def write(payload, start_signal, request_headers):
                await start_signal.wait()
                return await client.patch(owner.event_path, headers=request_headers, json=payload)

            async with asyncio.TaskGroup() as group:
                jobs = [group.create_task(write(payload, release, headers)) for payload in writes]
                release.set()
            replies = [job.result() for job in jobs]
            statuses = [reply.status_code for reply in replies]
            report["pairs"].append({"base_version": expected_version, "statuses": statuses})
            assert sorted(statuses) == [200, 409]
            winner = replies[statuses.index(200)].json()
            owner.version = winner["version"]
            assert owner.version == expected_version + 1
            snapshot = await client.get(owner.event_path + "/snapshot", headers=owner.headers)
            assert snapshot.json()["event"]["description"] == winner["description"]
            assert snapshot.json()["validation"]["feasible"]
            foreign = await client.get(owner.event_path + "/snapshot", headers=other.headers)
            assert foreign.status_code == 404 and winner["description"] not in foreign.text


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("bench", "contend", "mixed", "soak"))
    mode = parser.parse_args().mode
    if not Path("alembic.ini").is_file():
        parser.error("Run from the backend directory.")
    data = Path("data").resolve()
    lock = data / "round6-gemini-launch.lock"
    try:
        with lock.open("x", encoding="utf-8") as handle:
            handle.write(str(os.getpid()))
    except FileExistsError:
        parser.error("Another Round 6 load or Gemini batch is active or needs reconciliation.")
    try:
        with keep_host_awake() as sleep_inhibited:
            run_benchmark(data, mode, sleep_inhibited)
    finally:
        lock.unlink(missing_ok=True)


def run_benchmark(data: Path, mode: str, sleep_inhibited: bool):
    run_id = f"round6-{mode}-{uuid4().hex[:10]}"
    database = data / f"missionflow-playwright-round6-load-{run_id}.db"
    output = data / f"{run_id}.json"
    os.environ.update(
        ENVIRONMENT="test",
        DATABASE_URL=f"sqlite:///{database.as_posix()}",
        JWT_SECRET=uuid4().hex,
        AI_PROVIDER="mock",
        ENABLE_DEMO_SEED="false",
        GEMINI_API_KEY="",
        OPENAI_API_KEY="",
        MISSIONFLOW_E2E_ROUND6="1",
        MISSIONFLOW_E2E_MEASURE_SQL="1",
    )
    report = {
        "run_id": run_id,
        "mode": mode,
        "database": database.name,
        "base_url": BASE_URL,
        "system_sleep_inhibited_for_run": sleep_inhibited,
    }
    print(
        f"Safe benchmark endpoints bound only to loopback. Evidence: data/{output.name}", flush=True
    )
    with (data / f"{run_id}.log").open("w", encoding="utf8") as log:
        process = subprocess.Popen(
            [sys.executable, "-m", "tests.run_round3_server", str(PORT)],
            stdout=log,
            stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        try:
            with httpx.Client(base_url=BASE_URL, trust_env=False, timeout=1) as probe:
                deadline = perf_counter() + 60
                while perf_counter() < deadline:
                    assert process.poll() is None
                    try:
                        if probe.get("/ready").json() == {"status": "ready"}:
                            break
                    except httpx.HTTPError:
                        pass
                    sleep(0.25)
                else:
                    raise RuntimeError("Isolated server did not report ready.")
            log_path = data / f"{run_id}.log"
            match = re.search(
                r"Started server process \[(\d+)\]", log_path.read_text(encoding="utf-8")
            )
            if match is None:
                raise RuntimeError("Uvicorn did not report its process ID.")
            server_pid = int(match.group(1))
            report["server_pid"] = server_pid
            asyncio.run(run(mode, fixtures(), server_pid, report))
            report["status"] = "passed"
        except Exception as error:
            report.update(status="failed", error_type=type(error).__name__)
            if any(
                isinstance(stage, dict) and "interruption_gap_seconds" in stage
                for stage in report.values()
            ):
                report["status"] = "interrupted"
            raise
        finally:
            process.terminate()
            process.wait(timeout=15)
            output.write_text(json.dumps(report, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
