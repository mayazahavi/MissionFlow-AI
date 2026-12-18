# QA Round 6 system quality report

**QA Round 6 local acceptance is complete (18 December 2026).** All 100 mandatory scoped verification rows passed, including the closure gate. The [verification matrix](qa-round-6-verification.md) records the outcome and evidence for each requirement. The native Windows WebKit full-link traversal limitation and deployment prerequisites are disclosed below. See also the [case registry](qa-round-6-results.json), [checkpoint](qa-round-6-progress.md), [evidence](qa-round-6-evidence.md), [resume](qa-round-6-resume.md), [API inventory](qa-round-6-api-inventory.md) and [specification](qa-round-6-spec.md).

## Equipment assignment investigation

The two original R6-004B failures showed an equipment assignment absent in a later API read, although the cross-event requests had returned the expected 404 or 422. The pytest fixture shared a single SQLAlchemy session across those requests. Activity updates had already flushed a change to their assignments before the reference check rejected the request. The fixture did not roll back the request, so its next read saw an uncommitted deletion.

The corrected tests keep the real request-scoped dependency and point its session factory at a disposable SQLite database. After every rejection they open a new read-only SQLite connection and compare the persisted assignment ID, activity, resource, units, role and capability for both events. Both cases passed. The API snapshots and History also matched. The production dependency already rolled the change back, so this investigation required a test correction. The initial failures remain in `backend/data/round6-parent.xml` and the corrected results are in `backend/data/round6-parent-independent.xml`.

## Baseline and early findings

The clean local baseline matches the reviewed Round 5 SHA. Its new deterministic run passed 198 backend tests with six explicit live skips. The frontend passed nine unit cases and both TypeScript checks. Both historically outstanding browser cases passed in a fresh Chromium run. Independent migrated startup and signup smokes passed in Chromium, Firefox and WebKit. WebKit first hit the navigation timeout while the registration request was pending and then passed with explicit response synchronization.

## Defensive threat review

| Boundary | Assets and failure mode | Scoped verification |
|---|---|---|
| Browser → API | Bearer sessions, identity and event records. Stale or wrong-account sessions could expose cached records or enable writes. | Verify current database role/activity, ownership of parent and child records, scoped queries, expiry and session cache cleanup. |
| API → database | Plan versions, assignments, outages and audit. Concurrent or stale edits could commit partial or invalid state. | Check version baselines, constraint validation, atomic approval, rollback and exact readback on disposable databases. |
| API → Gemini | Provider key, event context, call budget and private user input. An overly broad context or verbose log could disclose data. | Verify precisely scoped context, server-only credentials, structured validation, redaction and bounded calls with synthetic inputs. |
| Gemini → application | Structured intent and narrative are untrusted. Model text must remain separate from the independent solver, validator and approval flow. | Review typed contracts, maintain local validation and prove preview/simulation isolation. |
| Public and operational endpoints | Cost, availability and diagnostics. Expensive password verification or malformed config can degrade service. | Verify bounded admission, safe typed errors, dependency hygiene, readiness and bounded local performance. |

The relevant [OWASP ASVS](https://asvs.owasp.org/) areas are Authentication, Self-contained Tokens, Authorization, Validation, Secure Configuration, Logging and Error Handling. The [OWASP API Security Top 10](https://api-security.owasp.org/editions/2023/en/0x04-release-notes/) is used to map object/property/function authorization, authentication, resource consumption, sensitive business flows, configuration and upstream API consumption. User-supplied URL fetching, payment, social sign-in and account sharing are outside the supplied product surface. These checks are scoped engineering evidence.

## Defect register

| ID | Observed | Current status |
|---|---|---|
| R6-BUG-001 | Invalid production setting combinations were accepted in the isolated config baseline. | Bounds and production guards in `backend/app/config.py`. Patched focused run `backend/data/round6-safety-b.xml` passed. |
| R6-BUG-002 | Access-token verification did not require all claims in the issued-token contract. | Required claims and accepted types made explicit in `backend/app/security.py`. Contract and issued-session tests passed in `round6-safety-b.xml`. |
| R6-BUG-003 | Authentication flow lacked admission limits, and the absent-account branch skipped password verification. | Added process-local login and registration admission, concurrent hash slots and uniform verification work. Focused tests passed in `round6-safety-b.xml`. Cross-worker coordination remains a Round 7 gate. |
| R6-BUG-004 | The Python audit reported advisories for AnyIO, Starlette, pytest and the isolated venv's bundled pip. | Updated compatible floors and dev tooling. The patched isolated environment returned zero matches in `backend/data/round6-pip-audit-final.json`. |
| R6-BUG-005 | Timeline title and time combined into a single inaccessible text token in some activity cards. | Added explicit spacing while preserving storage-independent geometry. Focused accessibility and geometry rerun passed in `frontend/test-results/round6-chromium-controlled-axe-rerun.json`. |
| R6-BUG-006 | An absolute earliest local start was recognized but incident review still required a relative delay. | Unified arrival checks across incident review, solver and approval. Controlled Chromium and corrected real W3 passed. The Round 3 missing-details question was restored and its exact rerun passed. |
| R6-BUG-007 | Provider-attempt limits did not bound the number of simultaneous admitted whole AI workflows per manager. | Added one active workflow per manager and five per process by default. Five held workflows, an independent manual write, typed 429, release, timeout and cancellation were exercised in `backend/data/round6-full.xml`. |
| R6-BUG-008 | The planner treated keeping existing AV and projector requirements as unsupported. | The planner now recognizes unchanged saved requirements, preserves unsupported edits for review and grounds explicitly grouped local slots. Controlled Chromium and corrected real W2 passed. |
| R6-BUG-009 | A caught server exception returned a safe 500, but the allowed browser origin could not read it. | CORS now wraps the application error middleware. Exact-origin, unlisted-origin, typed 500 and redaction checks passed in `backend/data/round6-cors-fixed.xml` and `backend/data/round6-auth-end.xml`. |
| R6-BUG-010 | The schedule planner entered provider roles before the solver's known size and duration limits. | The orchestrator and solver now apply the same limit. The authenticated boundary cases in `backend/data/round6-resumed-api.xml` verify 100 active activities, 50 active rooms and 31 days are inclusive; above-cap previews return `SEARCH_LIMIT` before provider work or mutation. |
| R6-BUG-011 | Axe reported insufficient contrast on rich success toasts in five workflow states. | The root toaster now uses the workspace's verified, warning, info and conflict color tokens. The loaded Chrome workflow scan passed after the change. See `frontend/test-results/round6-chrome-controlled-axe-workflows-rerun.json`. |
| R6-BUG-012 | While closed with Escape at 200% native browser zoom, the planner dialog lost keyboard focus. | The shared dialog restores its connected opener while preserving explicit calendar, History and Settings focus callbacks. Native zoom and five related browser cases passed. `round6-chromium-controlled-native-zoom-corrected.json` and `round6-chromium-controlled-dialog-regression.json`. |
| R6-BUG-013 | A narration retry accepted an expired proposal or persisted narration after the event changed while the provider was responding. | The API checks expiry before provider dispatch and the event version, owner, editable state and proposal status again in the write. Both formerly failing cases returned `STALE_PROPOSAL` without updating the proposal. `backend/data/round6-narration-before.xml` and `backend/data/round6-narration-after.xml`. |
| R6-BUG-014 | P0 version integrity. A late incident interpretation returned an obsolete successful result after a concurrent event edit. | `backend/app/ai/orchestrator.py` checks current version after provider return and records failure only for the claimed incident revision. A fresh retry uses the current version. `round6-late-incident-before.xml` and `round6-late-incident-after.xml` (43 passed). |
| R6-BUG-015 | P0 version integrity. An early planner clarification bypassed the late-version check and returned HTTP 200 for an obsolete plan. | The orchestrator applies the current-version check to every planner outcome, including clarification, no changes and search limits. `round6-late-clarification-before.xml` and `round6-late-clarification-after.xml`. |
| R6-BUG-016 | P1 draft continuity. A late draft clarification that made no changes returned obsolete content despite a concurrent manual save. | `backend/app/api/planning.py` checks the current owned draft version after the provider returns, including unchanged output. The newer manual edit remains persisted. Same before/after late-clarification reports. |
| R6-BUG-017 | P1 accessibility. Computed input boundary contrast was 1.31:1. Authentication, portfolio and event workspace CSS overrides used the decorative border color for controls. | Introduced a shared control-border color and removed conflicting overrides in `index.css`, `public-pages.css`, `portfolio.css` and `event-workspace.css`. Actual browser measurement reached 3.76:1. Final Chromium public/workspace axe, text-literal and contrast batch passed four tests. |
| R6-HARNESS-001 | The original mixed test encountered a 10,310-second host-clock gap. Windows process measurements captured the virtual environment launcher. | Retained the interrupted evidence. The runner detects host pauses, requests temporary sleep inhibition on Windows, and measures the Uvicorn PID. The complete mixed retry passed. |
| R6-HARNESS-002 | Programmatic Alembic migration reset the running test process's logging configuration. | Startup migration accepts explicit opt-out of logger configuration for in-process callers. Migration, provider and API logging passed the ordered 81-test rerun, followed by the complete backend run. Ordinary CLI migration keeps its configured logging. |
| R6-HARNESS-003 | **P0 investigation, test harness.** The cross-event activity reference test observed an uncommitted deletion on its shared fixture session. | Production request rollback and fresh read-only database connections verified the original assignments. `backend/tests/test_qa_round6_security.py`, `round6-parent.xml` and `round6-parent-independent.xml`. PostgreSQL verification stays within the separate deployment gate. |
| R6-HARNESS-004 | **P1, browser harness.** Windows profile permissions, reused loopback ports and a dev-server lazy-route load affected isolated browser runs. | Explicit, bounded port offsets in `frontend/playwright.config.ts` and a 20-second wait for the heading in the browser harness. Independent Firefox and WebKit mobile reruns passed. Startup clashes and the limited parallel-run timeout are in the evidence. |

Severity for the product register is P0 on production configuration, JWT verification, dependency safety, incorrect confirmed incident facts and stale narration writes (001, 002, 004, 006, 013). Admission, accessibility, planning interpretation, CORS and planner size checks are P1 on the local acceptance scope (003, 005, 007–012). Root causes and the focused rechecks are in the preceding rows and the [evidence index](qa-round-6-evidence.md). The mobile Firefox profile rejection, overlapping sandbox ports, WebKit cold route timing, liveness-response oracle and Chromium coverage API mapping were test-harness issues. Their failed runs are retained separately from product defect evidence. The dependency audit applies to the isolated environment and frozen lockfile tested, which bounds the supply-chain finding.

## Real Gemini outcomes

All four exact Round 6 workflows passed with the configured `gemini-3.5-flash-lite` on isolated data. Previous failed attempts remain in the execution ledger. The owner raised the cumulative cap from 24 to 38 with at most eight attempts per rolling minute and free tier only. The ledger records 15 actual attempts and 34 conservatively charged slots, including failed reservations. These figures measure different things. No production account or event was used.

| Case | Final actual Gemini attempts | Verified result | Local Playwright report |
|---|---:|---|---|
| R6-021A, Event Creator | 2 | Draft in the correct time zone, exact event/activity/resource facts and explicit save. The first upstream error recovered within one retry. | `frontend/test-results/round6-chromium-gemini-live-a-f42836c523.json` |
| R6-021B, Schedule Planner | 3 | Exact three placements, existing per-activity resource requirements and gap, English explanation, no pre-approval change, one approval version and audit. | `frontend/test-results/round6-chromium-gemini-live-b-8b6ed69075.json` |
| R6-021C, Incident Resolver | 4 | Exact 11:30 event-local lower bound, preserved relative gap and duration, Hebrew explanation and explicit approval with persisted rule and History. | `frontend/test-results/round6-chromium-gemini-live-c-910da66eec.json` |
| R6-021D, Scenario Simulator | 2 | Correct 2→1→2 capacity and legal alternatives, Hebrew narration and unchanged real snapshot/version/outages/audit after reload. | `frontend/test-results/round6-chromium-gemini-live-d-97a65b43b9.json` |

The local redacted attempt ledger is `backend/data/round6-gemini-ledger.json`. Account-side entitlement and billing status were not independently queried. The existing API configuration was used throughout.

## Browser regression and local performance

The latest complete backend run on 18 December recorded **456 passes, six explicit live opt-in skips and zero failures in 715.43 seconds**. Coverage reached 4,615 of 5,088 application lines (90.70%) and 1,301 of 1,646 branches (79.04%). See `backend/data/round6-dec18-full.xml` and `backend/data/round6-dec18-coverage.xml`. The previous 417-test execution, independent equipment readback and focused 24-case rule suite remain in the historical evidence. The strengthened provider-scope test also passed separately in `round6-scoped-provider-final.xml`.

The browser regression returned 31 unique Round 3 passes after its focused correction, 71 Round 4 passes, 51 Round 5 passes and 13 shared suite passes after one controlled fixture correction. The previous-round live cases appear as explicit skips in the controlled runs. The four earlier real Gemini runs above cover the required provider scenarios. This continuation has dispatched zero live Gemini requests.

The prior controlled Chromium batch and its corrected targeted reports covered 21 distinct Round 6 tests, with separately executed live, production timing and restart cases. On 18 December the mobile error-recovery/credential case, measured contrast case and keyboard-dialog case added three distinct Chromium cases. The affected public/workspace accessibility and literal-text cases passed again after the CSS correction. Firefox and WebKit passed the mobile journey, and WebKit additionally passed actual timeline/list/dialog keyboard operations. Sources, raw reports and screenshots are indexed in the [evidence log](qa-round-6-evidence.md).

The final affected browser rerun passed three tests covering W1 draft clarification retry, W2 exact schedule placement and W3 Hebrew incident recovery and approval in controlled mode. `frontend/test-results/round6-chromium-ai-final-20261218.json`. The final axe/control/literal-text batch passed four tests in `round6-chromium-final-20261218.json`. The current production client build and both TypeScript gates exited successfully, all nine frontend unit tests passed, severe Ruff and changed test-module checks passed, and the secret scanner self-test scanned 228 workspace files, 39 built assets and local commit messages with zero matches.

| Coverage area | Executed assertions and measurement scope |
| --- | --- |
| Authentication and ownership | 42 protected route guards, ten protected reads, 12 ordinary workspace operations and remaining AI workflow operation types verified with independent owner, other-manager, Viewer and inactive sessions as applicable. Before/after state and audit checked on denials. |
| Schedule and approval | Concrete C1–C5 boundaries, legal incumbent, stale/expired approval, competing writes, restore and rollback were exercised on isolated records. |
| Provider and simulation | Controlled transport retries and invalid schema fields for all six roles, persisted concurrent API-to-database telemetry for all four workflows, foreign-context canaries and obsolete provider responses verified. Simulation remains isolated and prior real Gemini role evidence is retained. |
| Frontend JavaScript | One Chromium incident journey reached 34 first-party modules. V8 observed 71 function entries and recorded execution of 27 in `IncidentsPage.tsx`. This is a sampled generated-code result for the locked-recovery path. Frontend-wide line and branch totals were not computed. |

| Local check | Sample | Observed | Acceptance target | Artifact |
| --- | ---: | ---: | --- | --- |
| Owned portfolio, cold / warm | 10 / 50 | p95 55.40 / 26.00 ms | Warm p95 ≤1 second | `backend/data/round6-bench-cdebd2dda6.json` |
| Legal snapshot, cold / warm | 10 / 50 | p95 116.74 / 30.06 ms | Warm p95 ≤1 second | `backend/data/round6-bench-cdebd2dda6.json` |
| Versioned edit | 30 | p95 44.74 ms | p95 ≤2 seconds and one audit per edit | `backend/data/round6-bench-cdebd2dda6.json` |
| Mixed reads, 10 clients | 1,200 total requests | p95 220.27 ms, 0 unexpected errors | p95 ≤2 seconds; unexpected errors ≤1% | `backend/data/round6-mixed-f81ec8ce07.json` |
| Mixed reads, 20 clients | 2,386 total requests | p95 414.40 ms, 0 unexpected errors | p95 ≤2 seconds; unexpected errors ≤1% | `backend/data/round6-mixed-f81ec8ce07.json` |
| Five-minute soak, 5 clients | 1,495 total requests | p95 122.38 ms reads; 134.37 ms overall | Stability and integrity throughout | `backend/data/round6-soak-c101345255.json` |
| Validator, 25 activities | 100 warm / 100 cold | p95 20.93 / 65.81 ms | p95 ≤1 second for each sample (PRD) | `backend/data/round6-full.xml` |
| Validator, 50 and 100 activities | 30 warm and 30 cold per variant | p95 74.66 / 162.02 ms, worst across variants | p95 ≤2 / ≤4 seconds for 50 / 100 | `backend/data/round6-full.xml` |
| Usable production workspace, cold / warm | 5 separate contexts / 10 repeat navigations | p95 1,560.61 / 1,653.72 ms | p95 ≤3 / ≤2 seconds | `frontend/test-results/round6-chromium-controlled-production-perf.json` |
| Controlled delayed planner feedback | One 2-second controlled delay, browser workflow with repeat click | 114.4 ms, one dispatched request | Pending feedback within 250 ms; no duplicate writes | `frontend/test-results/round6-chromium-controlled-delayed-planner-final.json` |
| CP-SAT model budget and legality | 60 runs, 10 each per size/variant | 50 independently valid, 10 honest search limits | Within solver budget and measured overhead; 25-activity feasible case succeeds | `backend/data/round6-full.xml` |

Both mixed stages returned zero unexpected errors. Ten shared-event edit pairs each returned one accepted write and one safe version conflict. Final versions, History and validation matched the fixture. `backend/data/round6-contend-635adfeb06.json`.

The soak finished with zero unexpected errors and preserved data integrity. Private memory started at 359.1 MB and remained at 364.1 MB during the 60-second idle sample. The 60 seeded CP-SAT runs produced 50 independently legal plans and 10 `SEARCH_LIMIT` results on the 100-activity complex fixture. The production browser timing captured no failed same-origin responses or unhandled page errors. These are local measurements on Windows 11, eight logical cores and 8.36 GB physical RAM.

## Persistence and controlled failures

Two independent Chromium runs used the same migrated disposable SQLite file. The first signed in, activated a plan, approved a room outage, ran a read-only multi-outage simulation and signed out. Then Playwright stopped the first Uvicorn process, started the second and signed in again. The exact event version, activities, requirements, ten saved dependencies, outage and History matched after reload. The two raw artifacts end in `restart-6d22811deb47-prepare.json` and `restart-6d22811deb47-verify.json`.

Six separate commit-failure tests checked event creation, metadata, activity, room, approved recovery and outage restoration. A forced database failure after flush left the previous snapshot, portfolio, History and incident state intact. The same authorized operation succeeded once when retried. `backend/data/round6-rollback.xml` and `backend/data/round6-rollback-resource.xml`.

All 78 controlled Gemini transport combinations passed across six role contracts. Six additional role-specific invalid-field cases also passed in the final typed-property batch. The tests cover transient 503 and network failures, an actual delayed transport, 429 variants, 400, model refusal, malformed or incompatible JSON, token truncation, exhausted local quota and oversized input. They assert dispatch count, safe error and correlation, redaction, checked retry delay and no fabricated token counts. The first raw run retains six incorrect quota expectations. The fixed-clock rerun verified the six exact quota resets. `backend/data/round6-provider-boundary.xml` and `backend/data/round6-provider-quota.xml`.

## Accessibility and browsers

Chromium, Firefox and WebKit completed isolated startup and the primary workflows. Chromium and Firefox passed the English calendar, actual timeline geometry, timezone-only update, stale-snapshot and keyboard-only targeted cases. Chrome and Edge installed channels completed their smoke checks. WebKit passed the calendar, geometry, timezone and stale-snapshot checks. Full-link keyboard traversal from the public page remains unverified in the Windows Playwright WebKit build. Plain `Tab` reached form controls on a minimal document and `Alt+Tab` lost document focus in the harness. Apple's Safari shortcut guidance covers the macOS browser. [Playwright WebKit keyboard guidance](https://github.com/microsoft/playwright/issues/5609) and [Apple Safari keyboard shortcuts](https://support.apple.com/guide/safari/keyboard-shortcuts-and-gestures-cpsh003/mac).

Six viewport sizes, from 320×568 to 1440×900, passed primary-route overflow checks. Chrome passed the added schedule, recovery, simulation and drawer axe states as well as the 320px sign-in focus and target checks. Native 200% Chromium zoom passed the login, portfolio, schedule and planner dialog checks after the focus correction. NVDA directly announced the registration heading, planner dialog, Apply schedule and successful schedule update. The browser reports, remaining assistive-technology gaps and screenshots are indexed in the [evidence](qa-round-6-evidence.md). [Playwright extension test setup](https://playwright.dev/docs/chrome-extensions) and [Chromium tabs zoom API](https://developer.chrome.com/docs/extensions/reference/api/tabs).

| Surface | Chromium | Firefox | WebKit | Evidence family under `frontend/test-results` |
| --- | --- | --- | --- | --- |
| Migrated API, signup and empty portfolio | Passed | Passed | Passed on rerun | `round6-*-controlled-harness*.json` |
| New-account core manual and AI journeys | Both passed | Both passed | AI passed. Manual passed with targeted click/navigation synchronization. | `round6-*-controlled-journeys.json`, `round6-webkit-controlled-manual-maintained.json` |
| Calendar, timeline geometry, zone-only settings, stale workspace | Passed | Passed with exact keyboard and calendar reruns | Passed | `round6-*-controlled-details*.json` |
| Full link-tab traversal from landing | Passed | Passed in focused rerun | Open on Windows WebKit | `round6-*-controlled-details*.json` |
| Targeted timeline/list/modal keyboard | Passed with Tab/Shift+Tab, Enter/Space and Escape focus return | Prior full keyboard journey passed | Passed with Tab/Shift+Tab, Enter/Space and Escape focus return | `round6-*-keyboard-contrast-20261218-before.json` |
| Six viewport sizes and 200% native zoom | Six of six primary-route reflows. Native zoom passed. 390px error/disabled/retry passed. | Representative 320px locked recovery and empty History passed | Representative 320px locked recovery and empty History passed | `round6-chromium-controlled-responsive.json`, `round6-chromium-controlled-native-zoom-corrected.json`, `round6-chromium-rare-states-20261218-confirmed.json` |
| Automated axe across public, workspace and AI result states | Executed across all required major states, including corrected notification and field contrast | Representative mobile states audited | Representative mobile states audited | `round6-chromium-final-20261218.json`, `round6-chromium-rare-states-20261218-confirmed.json` |
| Native installed channels and assistive technology | Chrome and Edge smoke passed. Observed NVDA speech in installed Chrome. | NVDA observation uses Chrome as the reference browser | NVDA observation uses Chrome as the reference browser | `round6-msedge-controlled-installed-channel.json`, `round6-chrome-controlled-nvda-*.json` |

| WCAG areas checked | Local method and evidence | Acceptance scope |
| --- | --- | --- |
| 1.3.1, 3.3.1, 3.3.2, 4.1.2 | Axe, accessibility locators, form validation, labeled calendar and resource controls, heading, dialog and error assertions. | Executed for primary routes and tested states. |
| 1.4.3, 1.4.11, 1.4.4, 1.4.10, 2.5.8 | Computed axe contrast, 200% native zoom, six actual widths and measured 320px sign-in target boxes. | Measured boundary 3.76:1, action text 5.04:1 and field/heading 16.80:1. Shared portfolio search, room select and AI textarea colors verified. Pending disabled state scanned and recovered. |
| 2.1.1, 2.1.2, 2.4.7, 2.4.11 | Actual browser key events, calendar and focus return, native zoom dialog regression, visible focus samples. | Core primary keyboard journeys and targeted required WebKit dialog passed. Full Windows WebKit landing link traversal remains an environment-specific limitation. |
| 3.1.1, 3.1.2, 4.1.3 | English document language, Hebrew prose direction, actual locale-specific date/time display, NVDA status announcements. | English/Hebrew primary states verified. |

## Local operational diagnostics

`/health` reports that the API process answers. `/ready` also checks the database connection and the exact Alembic head. A readiness failure calls for checking the database connection and migration revision before taking traffic. The service start command runs `alembic upgrade head` before launching its single worker.

| Signal | Meaning and next action |
|---|---|
| `AI_WORKFLOW_BUSY`, `AUTH_RATE_LIMIT` | The API's local admission limit is active. Use `Retry-After` before repeating the same operation. |
| `AI_KEY_MISSING` | The configured server provider lacks a key. The local no-key run reached manual event activation. |
| `AI_PROVIDER_ERROR`, `AI_TIMEOUT`, `AI_RATE_LIMIT`, `AI_QUOTA` | Correlate request ID, provider role and attempt in the execution ledger. Distinguish the local budget from upstream service availability before retrying. |
| `SEARCH_LIMIT` | The solver hit a supported search or model limit. Review size, event window and the diagnostics, or simplify the candidate problem. |
| `INFEASIBLE` | Hard constraints rule out the proposed work. Review the actual locked placement, capacity, availability or dependency shown. |
| `WRITE_CONFLICT`, `STALE_PROPOSAL` | Reload the current event version and review changes before submitting the current proposal. |

Error responses carry `X-Request-ID` for matching safe server diagnostics and, where an AI attempt was made, its `ai_executions` row. Versioned changes are traced independently through History. Local traces and raw test reports can contain disposable accounts and test prompts. The published evidence cites sanitized summaries. Account/provider entitlement, hosted headers, TLS, production PostgreSQL and distributed limits remain Round 7 work.

## Local restart and test isolation

For the ordinary local application, use the two PowerShell terminals and the existing backend and frontend environment described in [Windows setup](../README.md#local-setup-on-windows). Install the updated dependency pins when setting up this checkout. Round 6 added no migration revision. `alembic upgrade head` verifies or applies the existing migration chain when the ordinary service is restarted. The investigation and test runners used disposable SQLite files, so the equipment check required no migration or alteration of ordinary event data.

For the deterministic backend suite, run this from `backend` with the isolated Round 6 virtual environment:

```powershell
$env:MISSIONFLOW_LIVE_GEMINI = "0"
.\data\round6-venv\Scripts\python.exe -m pytest -q --basetemp data/pytest-round6-recheck
```

For a new controlled Chromium run from `frontend`:

```powershell
$env:MISSIONFLOW_E2E_ROUND6 = "1"
$env:MISSIONFLOW_E2E_PROVIDER_MODE = "controlled"
$env:MISSIONFLOW_E2E_ENGINE = "chromium"
$env:MISSIONFLOW_E2E_REPORT_SUFFIX = "local-recheck"
$env:MISSIONFLOW_BACKEND_PYTHON = (Resolve-Path "../backend/data/round6-venv/Scripts/python.exe").Path
$env:PLAYWRIGHT_BROWSERS_PATH = (Resolve-Path "../backend/data/round6-browsers").Path
node node_modules/@playwright/test/cli.js test --project chromium -g "R6-|Q6-B fixture preflight" --output test-results/round6-local-recheck
```

The harness allocates a fresh database file and selects the controlled provider before the API starts. Existing raw reports and the live attempt ledger remain the evidence for the separate Gemini acceptance checks.

## Scope limits and Round 7 prerequisites

- The genuine three-engine core workflows and the required targeted WebKit timeline/modal keyboard test passed. Full landing-link traversal using Windows WebKit's native tab behavior remains unverified. The primary keyboard-only landing journeys passed Chromium and Firefox. Local testing and scoped axe/NVDA evidence are bounded engineering verification; a formal conformance claim would require further external assessment.
- Provider entitlement and billing status were not queried. The existing four real cases and unchanged attempt ledger provide Round 6 live evidence. The 18 December changes were verified with actual API and browser paths using a controlled transport.
- Production PostgreSQL locking and migration on the deployment environment, managed backups/restore, hosted HTTPS/headers/CORS, cloud performance and cross-worker quota coordination belong to Round 7. Docker execution was unavailable locally; the source build and configuration checks are recorded.
- Repository-wide historical Ruff style diagnostics remain tracked. The severe-name checks and current Round 6 test module checks passed.

This continuation used isolated SQLite and left the ordinary application and its database alone. The isolated launch settings are confined to Playwright. The working tree still contains the existing Round 6 changes and the current tests and reports for review.
