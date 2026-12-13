"""Run the existing opt-in Gemini API regressions with one paced request budget."""

import os
import sys
from collections import deque
from time import monotonic, sleep

import pytest


def main():
    if os.getenv("MISSIONFLOW_LIVE_GEMINI") != "1":
        raise SystemExit("Set MISSIONFLOW_LIVE_GEMINI=1 to run Gemini integration tests.")

    from app.ai.providers import UsageBudget

    original_consume = UsageBudget.consume
    calls: deque[float] = deque()
    total = peak = 0

    def paced_consume(self, input_estimate):
        nonlocal total, peak
        while calls:
            age = monotonic() - calls[0]
            if age >= 60:
                calls.popleft()
            elif len(calls) >= 8:
                sleep(60.05 - age)
            else:
                break
        original_consume(self, input_estimate)
        calls.append(monotonic())
        total += 1
        peak = max(peak, len(calls))

    os.environ["AI_REQUESTS_PER_MINUTE"] = "8"
    os.environ["AI_REQUESTS_PER_DAY"] = "35"
    os.environ["GEMINI_MODEL"] = "gemini-3.5-flash-lite"
    UsageBudget.consume = paced_consume
    try:
        status = pytest.main([
            "tests/test_gemini_live.py",
            "tests/test_comprehensive_regressions.py",
            "tests/test_event_setup_qa.py",
            "-k", "live_", "-q", "--tb=short", *sys.argv[1:],
        ])
    finally:
        UsageBudget.consume = original_consume
        print(f"Gemini request attempts: {total}; rolling 60-second peak: {peak}.", flush=True)
    return status


if __name__ == "__main__":
    raise SystemExit(main())
