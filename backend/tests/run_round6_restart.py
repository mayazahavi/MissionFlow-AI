"""Run both browser stages of the Round 6 persistence check on a fresh test database."""

import os
import subprocess
import sys
from pathlib import Path
from uuid import uuid4


def main() -> int:
    backend = Path.cwd().resolve()
    frontend = backend.parent / "frontend"
    if not (backend / "alembic.ini").is_file() or not (frontend / "playwright.config.ts").is_file():
        raise SystemExit("Run from the backend directory.")
    data = backend / "data"
    run = uuid4().hex[:12]
    database = data / f"missionflow-playwright-round6-chromium-restart-{run}.db"
    env = {
        **os.environ,
        "MISSIONFLOW_E2E_ROUND6": "1",
        "MISSIONFLOW_E2E_ENGINE": "chromium",
        "MISSIONFLOW_E2E_PROVIDER_MODE": "controlled",
        "MISSIONFLOW_E2E_DATABASE_PATH": str(database),
        "MISSIONFLOW_E2E_RESTART_RUN": run,
        "MISSIONFLOW_BACKEND_PYTHON": sys.executable,
        "PLAYWRIGHT_BROWSERS_PATH": str(data / "round6-browsers"),
        **{f"MISSIONFLOW_E2E_ROUND{number}": "0" for number in (3, 4, 5)},
    }
    print(f"Restart fixture {run}; reports in frontend/test-results.", flush=True)
    for stage, title in (("prepare", "prepares a persisted"), ("verify", "signs in after restart")):
        result = subprocess.run(
            [
                "node",
                "node_modules/@playwright/test/cli.js",
                "test",
                "e2e/qa-round6-restart.spec.ts",
                "--project",
                "chromium",
                "--grep",
                title,
                "--output",
                f"test-results/round6-restart-{run}-{stage}",
            ],
            cwd=frontend,
            env={
                **env,
                "MISSIONFLOW_E2E_RESTART_STAGE": stage,
                "MISSIONFLOW_E2E_REPORT_SUFFIX": f"restart-{run}-{stage}",
            },
            check=False,
        )
        if result.returncode:
            return result.returncode
        if not (data / f"round6-restart-{run}.json").is_file():
            raise RuntimeError("The startup fixture did not persist its evidence.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
