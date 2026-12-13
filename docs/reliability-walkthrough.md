# MissionFlow AI reliability walkthrough

## Run locally on Windows

Start the Backend from the repository root in PowerShell.

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Start the Frontend in a separate PowerShell window.

```powershell
Set-Location frontend
pnpm install --frozen-lockfile
pnpm dev --host 127.0.0.1
```

Open [MissionFlow AI](http://127.0.0.1:5173/) and sign in. The Gemini key stays in the Backend `.env` file. Docker and managed PostgreSQL use the same Alembic migration.

## Verify planning and incident continuity

1. Start a new event with **Create with AI**. Describe a keynote, two workshops and a panel. Say the keynote must finish before the workshops, the panel must run alone across all rooms, and the workshops may run in parallel. Leave dates and durations out of the first message.
2. Supply the missing dates and durations, then refer to the workshops by their shorter names. Review that the original four activities remain. Set the event time zone and give all activities valid durations. Confirm three suitable rooms. Review the draft before creating the event.
3. Open **Schedule → AI Planner** and ask it to choose the rooms and times. Review the timetable and the recognized scheduling rules, then apply. Confirm the keynote precedes both workshops. Check that the panel shares no part of its time with another activity. Two activities may meet exactly at an endpoint.
4. In **Incidents**, report an outage that overlaps a session in its assigned room. In **Review facts**, confirm the room and window. Keep an unaffected activity fixed if appropriate. Compare available plans and approve one. You can reject an option and review the remaining options.
5. Reload **Resources** and **Schedule**. The resource shows its approved outage and the day view lists the window. The room lane marks the same interval. **History** records the approval.
6. In **Simulations**, close the replacement room during the same time. Add another hypothetical outage if helpful. Open every alternative and confirm the old room is excluded while its approved outage is in effect. If alternatives are infeasible, review the listed conflicts. Return to **Schedule** and reload. Compare timings, assignments and event version with the pre-simulation state.
7. Return to **Resources** and select **Restore availability** on the original room. Check the restoration record in **History**. The original incident remains resolved and the solver can use the room after the effective restoration time, subject to any other availability limits.

Use a future test date if you want to exercise early restoration. The simulated outages and any draft data in these steps belong to the event you create for the walkthrough.

## Re-run verification

```powershell
# From backend
.\.venv\Scripts\python.exe -m pytest -q
$env:MISSIONFLOW_LIVE_GEMINI = '1'
.\.venv\Scripts\python.exe -m pytest -q -s tests/test_gemini_live.py -k draft_to_schedule
```

Run the other live checks in separate quota windows with `-k live_gemini_workflows` and `-k mandatory_incident_gap`. They use isolated test data, the existing server-side key and the configured model. See [the test ledger](../tests/test-run-ledger.md) for observed results.
