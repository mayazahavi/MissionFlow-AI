# QA Round 4 checkpoint log

Baseline is Git commit `d233fb2`, aligned with `origin/main` at the start. Authoritative inputs are the supplied Round 4 and Round 3 specifications, PRD v4 S09/W4, and the prior Round 3 verification report. Test runs use isolated SQLite and do not deploy.

| Checkpoint | State | Scope |
| --- | --- | --- |
| A | Executed | Baseline API 16 passed and three Round 3 W4 browser smoke cases passed. Expanded entry and lifecycle states passed in subsequent runs. |
| B | Executed | Core outage, timing, delay and clarification checks. All eight required live browser scenarios have passing evidence. |
| C | Executed | Independent verification and ranking, canonical state hashes and explicit revision guards. |
| D | Executed, with limits | Responsive visual checks, keyboard flow, provider failure recovery, forced search limit, stale/canceled navigation and account isolation. See the case matrix for exact scope. |
| E | Closed | Final backend, production build, controlled Chromium, earlier-round regression and all required Gemini cases have passing evidence. See the release matrix. |

Initial inspection identified specific reproduction targets. The modern typed endpoint accepts some explicitly empty or incomplete equipment outages, alternatives are not independently ranked using a consistent settings binding, and the UI can clear clarification questions using a checkbox without supplying answers. Scenario state is currently local to the component. Establish the actual behavior with tests before recording a fix or a passing case.

## Checkpoint A evidence

- `python -m pytest tests/test_simulation.py tests/test_operational_continuity.py tests/test_v4_workflows.py -q --tb=short --basetemp data/pytest-round4-a --junitxml data/round4-a-baseline.xml` · 16 passed, [JUnit](qa-round-4-evidence.md#run-round4-a-baseline).
- `MISSIONFLOW_E2E_ROUND3=1 MISSIONFLOW_E2E_REPORT_SUFFIX=round4-a-baseline` and Playwright `e2e/qa-round3.spec.ts --project chromium --grep SIM-E2E-01 --output test-results/round4-a-baseline` · 3 passed, [JSON](qa-round-4-evidence.md#run-round3-round4-a-baseline).
- Initial [API reproduction](qa-round-4-evidence.md#run-round4-repro) · five expected regression failures. Missing pooled count, foreign room, wrong legacy resource kind and out-of-event windows returned HTTP 200. The valid partial-outage result omitted effective capacity and ranked metrics.

## Checkpoint B and C progress

- Corrected request validation and clone-only changes in `backend/app/api/simulations.py`; distinct empty/no-impact/verified/infeasible/search-limit statuses; case evidence uses authoritative snapshots plus history, incidents and pending proposals.
- Added structured delays and clarification turns across `contracts.py`, `agents.py`, `incident_facts.py` and `orchestrator.py`. Updated review forms, abort and stale handling, metrics and explanation retry in `WhatIfPage.tsx`, `api.ts` and `types.ts`.
- Focused [API rerun](qa-round-4-evidence.md#run-round4-b) · 21 passed. Expanded boundary tests are in `backend/tests/test_qa_round4_simulations.py` and the reusable browser fixtures in `frontend/e2e/qa-event-fixtures.ts`.
- The first live batch passed LIVE-SIM-02. LIVE-SIM-01 returned computed results but narration failed the fact guard. LIVE-SIM-03 extracted the outage but incorrectly classified “minimize disruption” as an unsupported edit. Added explicit prompt guidance, model-output normalization for known objective phrases and verified outage dates, times and quantities to the narrator's evidence. Keep the first [live report](qa-round-4-evidence.md#run-round4-live-a) and run the targeted live retry.
- Next · finish current controlled and live batches, expand special UI/concurrency and boundary probes, then rerun all failed cases and affected Round 3 checks. Keep provider runs separate and pace attempts.

## Checkpoint C and D execution

- Initial controlled browser run · 37 passed, 1 failed. The controlled compound-outage fixture included Main Hall from the protected lunch statement as a third outage. Corrected provider fixture boundary; the three focused cases passed. Evidence in `frontend/test-results/round4-controlled-initial.json` and `round4-controlled-rerun.json`.
- Second live batch · LIVE-SIM-01/04 passed. LIVE-SIM-03 still failed because Gemini interpreted “preserve all activities” as two exact locks. Added source grounding for hypothetical preserve flags. LIVE-SIM-03/05/06 then passed in `round4-live-c.json`.
- LIVE-SIM-07 first failed because its setup incident included “original times if possible”; the incident produced authoritative time restrictions. Changed the test setup to explicitly flexible times and rooms and asserted no saved exact rules and B at 11:00. The same live scenario passed in `round4-live-e.json`.
- LIVE-SIM-08 computed and independently verified alternatives, then rejected ungrounded narration in the first run. The narration evidence now includes the reviewed dependency gap, earliest start and preservation rules. Live H passed with actual narration after one transient 503 and a successful retry. Live F and G retain the initial failures.
- Backend full regression at the earlier snapshot had 99 passes and six existing opt-in tests skipped. Expanded Round 4 API suite passed 32 tests. In a later run 35 passed and the circular-dependency test correctly received 422 but expected a raw string rather than the documented error envelope. The fixture assertion now reads `detail.message`.
- Frontend typecheck, nine Vitest cases and production build passed during checkpoint D. Initial browser integrity reruns isolated test defects in the textbox name, exact UI button label for the requirement removal dialog and resource update payload. Updated those selectors and payloads. The production simulator now keeps explicit UTC offsets while reviewed local clocks remain unchanged.

## Checkpoint E

- Full backend checkpoint passed 112, with six earlier opt-in tests skipped. Separate JUnit reruns passed eight arithmetic/DB checks, four resource-edge/race checks and nine ranking/provider-transport checks. The complete release rerun is running with the subsequent exact gap and room-turnover probes.
- Existing Round 3 Chromium regression passed all 21 cases. The initial broadened Round 4 Chromium run had 53 passes and three test-selection errors. The targeted closure fixed those and passed seven, including two new cases. Two lifecycle/continuity cases passed separately.
- Five [recovery closure](qa-round-4-evidence.md#run-round4-recovery-closure) Chromium cases passed for browser search limit, saved-lock contradiction, lunch-only protection, multi-day isolation and clarification. Four [late regression](qa-round-4-evidence.md#run-round4-late-regression) cases passed for overlength input and the legacy redirect, timeout while clarifying, one request during pending analysis, refresh and signed-in cross-account isolation. The complete final controlled suite is running.
- All eight mandatory Gemini scenarios have successful evidence. Read-only telemetry across the recorded live batches shows 36 attempts, one transient 503 and 35 successful provider responses. The maximum observed rolling minute was seven attempts against the harness cap of eight. This includes failed acceptance attempts and their reruns. Provider status alone does not count as a passing scenario.
- Frontend typecheck, nine Vitest tests, Playwright spec typecheck and production build passed after the simulation UI changes. In a separate pass, visually inspected desktop, mobile and 200%-equivalent reflow screenshots.
- A later clarification fix preserves distinct windows on the same resource, proposed placements and user-reviewed rules. The broad run's affected tests passed after restarting both servers. The [full browser snapshot](qa-round-4-evidence.md#run-round4-final-snapshot) passed 69 cases. The [targeted follow-up](qa-round-4-evidence.md#run-round4-last-cases) includes two additional distinct cases for a total of 71. The redacted Gemini ledger records the successful [live Hebrew multi-turn rerun](qa-round-4-evidence.md#run-round4-live-clarification).
- The full backend found a case where an incompatible staffing proposal could reach the solver. The solver fulfilled the original role by adding a second person while retaining the proposed wrong-role assignment. The simulator now rejects incomplete exact assignment lists in review and in direct API runs. The passing configuration still permits explicit additional eligible assignments.
- Repeat runs of Live 08 exposed intermittent omissions of the required minimum gap and the protected lunch slot. The simulator now grounds both explicit rules before asking the user to review them. The [minimum gap trace](qa-round-4-evidence.md#run-round4-live-narration-gate) and [protected slot trace](qa-round-4-evidence.md#run-round4-live-gap-retry) preserve both failures. The [exact Gemini rerun](qa-round-4-evidence.md#run-round4-live-protected-slots), [other affected real compound case](qa-round-4-evidence.md#run-round4-live-compound-closure), 11 API tests and three controlled Chromium rechecks passed.
- The complete existing controlled Round 3 suite finished with 31 passes and one live-only test skipped. The [final backend replay](qa-round-4-evidence.md#run-round4-backend-complete) finished with 152 passes and six previous opt-in live tests skipped. The redacted live ledger reached 57 attempts across 15 batches, peaking at seven per rolling minute.
- The regular database has not been changed, and no cloud deployment or Round 5 work was started.

**Closure on 13 December 2026 · Round 4 COMPLETE.** Use the [verification report](qa-round-4.md) for execution evidence and the recorded verification boundaries.
