# MissionFlow AI QA Round 3

See the [Round 3 completion matrix](qa-round-3-completion.md) for the follow-up run and its coverage of the remaining scenarios.

## Implementation

| Finding | Root cause and correction |
| --- | --- |
| BUG-015 · Suggested time zone | The wizard set the time zone locally and skipped the server's resource-window normalizer. Confirming the suggestion uses the existing draft save path and immediately replaces the displayed windows with the normalized values. Drafts retain the source wall clocks so changing a time zone can resolve them again. An ambiguous date or daylight-saving gap stays open for review. |
| BUG-016 · Similar recovery options | Solution exclusion counted assignment permutations as new options. CP-SAT now searches for distinct room or timing placements with different priorities. It filters duplicate impact profiles and dominated results. Recommendation ranking uses computed disruption, absolute shift, room changes and delay. |
| BUG-017 · Unnecessary assignments | Existing assignments and automatically added capacity could satisfy the same demand without preventing surplus. The solver ties added units to uncovered demand and accounts for replacements and role eligibility. An independent check rejects removable generated units before a proposal can be presented or approved. Users can still explicitly allocate extra resources. |
| BUG-018 · Constraint diagnostics and ranking | Diagnostics described base windows without subtracting outages. The planner now derives effective capacity and can show room eligibility, fixed dependency gaps and whole-event outages. A time-limited search can still find a verified feasible plan without proving optimality. For disjoint room windows, the model now uses the nearest legal placement as a search hint and its minimum possible shift as a bound. This addresses the reproduced ranking failure at 10:05. |
| BUG-019 · Partial equipment outage | The previous outage representation blocked the entire resource. Confirmed facts now hold the unavailable quantity. CP-SAT uses capacity by interval, and the independent verifier checks the same capacity against aggregate usage, including equipment setup and teardown. Inventory stays separate from outages and restoration. Legacy outages without quantities still represent full outages. |
| BUG-020 · Lock review | The same incident-specific lock could appear in two structured forms. Review uses a single set of protected activities for those locks. Editing and confirming facts invalidates previous plans. Existing event rules and locks still apply. |
| UX-010 and BUG-021 · Clarification | Speaker delay questions are derived from the unresolved activity and delay fields. The browser sends clarification and confirmation as separate operations. The follow-up test originally waited for the interpretation endpoint. Correcting the test exposed a UI bug in which an analysis timeout refreshed the workspace and incident list while the open incident kept its prior status. The open incident now refreshes, retains the answer and allows retry on the same report. |
| Preview, audit and provider reliability | Preview shows advances, delays and absolute shift separately. History groups time changes, shows event-local timestamps and schedule versions, records the approved explanation and impact, and links restoration to the original incident. If optional AI recovery advice fails after facts are confirmed, the verified plan identifies the unavailable advice. An extraction failure still stops the affected workflow and allows retry. |

The inventory model supports pooled counts and explicitly numbered equipment units. During each interval, named losses count once per distinct unit. Count-only reports establish a minimum loss equal to the highest reported count for that interval. The system uses the greater of that count and the number of distinct units identified. When a report has no unit identity, enter the total unavailable to record additional failures. Restoration preserves each outage as a historical record.

## Changed components

- Draft creation and follow-up use `backend/app/ai/draft_merge.py`, `contracts.py`, `incident_facts.py` and `agents.py`, plus `CreateEventPage.tsx`, `EventDetailsFields.tsx` and `ResourcePlanningFields.tsx`.
- Capacity, proposal isolation and approval use `constraints.py`, `schedule_solver.py`, `schedule_diagnostics.py`, `orchestrator.py`, `approval.py` and the existing incident, resource and simulation API routes.
- Operator views use `IncidentsPage.tsx`, `SchedulePage.tsx`, `ResourcesPage.tsx`, `WhatIfPage.tsx`, `WorkspaceUI.tsx`, `AuditChanges.tsx` and `HistoryPage.tsx`.
- Regression fixtures and executable checks are in [test_qa_round3.py](../backend/tests/test_qa_round3.py), [qa-round3.spec.ts](../frontend/e2e/qa-round3.spec.ts) and [run_round3_server.py](../backend/tests/run_round3_server.py).

The outage quantity and audit details use existing JSON fields. This update requires no new database migration. The Playwright server creates a fresh SQLite database and applies the existing Alembic revisions to it before starting FastAPI. The local user database is separate from these fixtures.

## Verification on 11 December 2026

| Case | Fixture and layer | Expected and observed result | AI mode and status |
| --- | --- | --- | --- |
| E2E-01 · BUG-015 | Availability Test, browser | The time-zone suggestion populated both local clocks, survived reload, and saved a room available from 09:00 to 13:00. The controlled planner accepted boundary starts and rejected placements extending past 13:00. | Controlled PASS. Gemini PASS for creation and reload. |
| E2E-02 and E2E-03 · Staff | Staff Availability Test, browser | The wizard saved one unscheduled 60-minute activity and the AV technician's 09:00–12:00 shift. The controlled planner accepted 10:00 and 11:00, rejected 11:30 and 14:00, and repeated 10:00 after discarding the preview. | Controlled PASS. Gemini PASS for extraction and save. |
| E2E-03 · Inventory edit | F2, browser and API reads | Reducing projector inventory to one correctly identified both overlapping activities and demand of two. Restoring inventory to two made the schedule valid and preserved the original bookings. | Controlled PASS. |
| INC-E2E-001 · BUG-016/017 | F1, browser and API reads | Opening started at or after the reported delay. Each proposed schedule satisfied role, duration, dependency, room and availability assertions. The chosen plan persisted after approval and appeared in History. | Controlled PASS. |
| INC-E2E-002 · BUG-017/018 | F1-B, browser and API reads | Every proposed schedule respected the restricted room and preserved qualified assignments and durations. The outage persisted after approval. | Controlled PASS. |
| INC-E2E-003 · BUG-017 | F1-C, browser and API reads | Proposed placements retained staffing requirements and avoided assigning Sarah during her outage. Approval and audit passed. | Controlled PASS. |
| INC-E2E-004-full · BUG-019 | F2, browser and API reads | Two unavailable units gave zero capacity during the reported window. Every proposed placement avoided it and approval recorded the outage. | Controlled PASS. |
| INC-E2E-004-partial · BUG-019 | F2, browser and API reads | The report resolved to one unit unavailable out of two. Every proposal respected reduced capacity. Approval persisted the outage, then restoration returned capacity to two and retained a linked audit record. | Controlled PASS. Gemini PASS through restoration. |
| INC-E2E-005 · UX-010/BUG-021 | F2, browser and API reads | The incomplete report asked for two missing facts. The controlled timeout preserved the answer and retry completed the same incident. Gemini extracted the activity and 45-minute delay and cleared the questions. | Controlled PASS. Gemini PASS through facts review. |
| INC-E2E-006-full · BUG-018/020 | F2, browser and API reads | No activities were marked fixed. The solver reported zero equipment capacity across the event and generated no proposal. | Controlled PASS. Gemini PASS for flexible facts review. |
| INC-E2E-006-locks · BUG-020 | F2, browser and API reads | Both explicit locks blocked recovery during the outage. Removing them in Review facts updated the requirements and enabled a verified recovery. | Controlled PASS. |
| INC-E2E-007 · BUG-017/018/020 | F1-C, browser and API reads | Only Networking Lunch was fixed. Every proposed recovery respected the new 15-minute gap and kept the existing dependencies and assignments valid. | Controlled PASS through approval. Gemini PASS for facts review. |
| SIM-E2E-01 · Shared capacity | F2, browser and API reads | Hypothetical capacity dropped to one against a simultaneous demand of two. Alternatives were independently checked and active data was identical after reload. | Controlled PASS. |
| Solver and integrity | Pytest, SQLite | Availability windows across resource types, DST gap, approved outages, exact dependency gaps, legitimate additional allocations, resource and access validation, stale and duplicate approval, rollback, and persistence. The reported room outage ranking case selected the legal 10:05 start in all 30 additional runs. | 71 passed. Six separate live tests are opt-in. |
| Frontend unit and production build | Vitest, TypeScript, Vite | 9 unit tests passed and production assets built successfully. | PASS. |
| Existing browser suite | Chromium and tablet, 26 cases | Existing workflows, zoom and proportional activity geometry, room outage overlays, and responsive layouts. | 16 passed and 10 duplicate tablet cases skipped as configured. |
| Round 3 browser suite | Chromium, 13 cases | Controlled responses at the AI provider boundary with the real application, migrated SQLite, CP-SAT and the independent validator. | 13 passed. |

Browser evidence includes the [Round 3 Playwright report](../frontend/playwright-report/round3-controlled/index.html), [controlled results JSON](../frontend/test-results/round3-controlled.json), [live facts-review results JSON](../frontend/test-results/round3-live-analysis.json), [live partial-outage results JSON](../frontend/test-results/round3-live.json), [equipment validation screenshot](../frontend/test-results/round3-final-browser/qa-round3-E2E-03-equipment-37e9e--both-concurrent-activities-chromium/quantity-validation.png) and [timeline screenshot](../frontend/test-results/round3-rerun-existing/design-refresh-short-timel-9f3c4-ut-extending-their-duration-chromium/schedule-timeline.png). The two current browser runs recorded 11 successful Gemini calls. Each used an eight-request rolling-minute cap.

All six opt-in API tests also passed against Gemini 3.5 Flash-Lite. The paced runner made 31 attempts and measured a peak of eight in a rolling minute. Twelve unrelated deterministic cases in the selected files were deselected for this live run.

| Live API case | Expected and observed result |
| --- | --- |
| Mandatory incident gap | A mandatory 15-minute gap was enforced or kept open for explicit clarification before any proposal. |
| Four AI workflows | Creation, planning, incident recovery and simulation met the assertions. The execution ledger confirmed successful calls for all six AI roles. |
| Draft to schedule | Structured rules carried from creation and clarification into a verified and approved schedule. |
| Exact staff shift | The missing-activity reproduction captured the technician-backed session. Two real planner runs produced the same exact 10:00 placement. |
| Location and time zone | A clear venue produced a suggestion while an ambiguous venue stayed unresolved. Both drafts kept the supplied wall clocks. |
| Detailed briefs | English and Hebrew event creation and clarification retained the verified resource windows through save and reload. |

TypeScript also checked the Playwright config and the new browser spec. Ruff's undefined-name and unused-import checks passed, and the secret scan found no provider keys in tracked source patterns or built assets.

There is remaining subcase coverage from the expanded checklist. The exact complex F1 free-text creation and all of the prescribed scheduling and manual-edit permutations were not each replayed from the browser. The minimum-gap boundary and equipment quantity cases have extra deterministic solver coverage. Production PostgreSQL and a dedicated Simulations QA round remain unverified in this run.

## Run the checks on Windows

The test environment uses Python 3.12, FastAPI, SQLite, CP-SAT, Vite, Playwright Chromium and a single browser worker. From the repository root, use these commands for the backend and deterministic browser checks. If Chromium is installed through Playwright, it selects the bundled test browser automatically. An alternate executable can be supplied via `MISSIONFLOW_CHROMIUM_PATH`.

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest -q --tb=short --basetemp data/pytest-round3-window-bound
Set-Location ../frontend
pnpm test
pnpm build
node node_modules/@playwright/test/cli.js test --grep-invert 'E2E-0|INC-E2E|SIM-E2E' --output test-results/round3-rerun-existing
$env:MISSIONFLOW_E2E_ROUND3 = '1'
node node_modules/@playwright/test/cli.js test e2e/qa-round3.spec.ts --project chromium --output test-results/round3-final-browser
```

From `frontend`, opt in to existing server-side Gemini credentials for the browser smoke tests. Run the two groups separately with at least a minute between groups to respect the rolling request window. The harness caps real calls, including retries, at eight per minute and 30 per day per test process.

```powershell
$env:MISSIONFLOW_E2E_ROUND3 = '1'
$env:MISSIONFLOW_E2E_LIVE_AI = '1'
$env:MISSIONFLOW_E2E_ANALYSIS_ONLY = '1'
node node_modules/@playwright/test/cli.js test e2e/qa-round3.spec.ts --project chromium --grep 'E2E-01|E2E-02|INC-E2E-005|INC-E2E-006-full|INC-E2E-007' --output test-results/round3-rerun-gemini-analysis
```

```powershell
$env:MISSIONFLOW_E2E_ANALYSIS_ONLY = '0'
node node_modules/@playwright/test/cli.js test e2e/qa-round3.spec.ts --project chromium --grep 'INC-E2E-004-partial' --output test-results/round3-rerun-gemini-partial
```

Run the existing opt-in API integration cases from `backend` after the browser test request window has elapsed.

```powershell
$env:MISSIONFLOW_LIVE_GEMINI = '1'
.\.venv\Scripts\python.exe -m tests.run_live_regression --basetemp data/pytest-round3-gemini
```

To use the changes locally, restart the backend using the existing [local setup](../README.md#local-setup-on-windows) and reload the frontend. No human action is needed to run the exercised cases.
