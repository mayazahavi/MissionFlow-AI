# MissionFlow AI QA Round 5

Baseline `main` at `5633c674c4e7d1a80c0ba8a3880d77ebcbab1d07`. The Code-Reviewed Round 5 specification and its §1.3 acceptance addendum govern this report. The normal database was outside every fixture, migration, and test server.

## Findings and corrections

| Finding | Correction | Execution evidence |
|---|---|---|
| Anonymous hero CTA opened sign-in. | The hero opens registration. The separate sign-in link and authenticated workspace navigation keep their own destinations. | Failing and passing Chromium reports `round5-cta-baseline` and `round5-public-fix`. |
| Settings accepted whitespace-only names and versioned them. | Pydantic trims and validates metadata, and generic PATCH rejects lifecycle status. Metadata transaction uses one versioned write and audit. | Failing `round5-api-repro.xml`, corrected `round5-api-fixed.xml`, independent-session race/rollback tests. |
| Session refresh and late responses could leave stale UI. | The client invalidates expired sessions, clears account caches and pending creation state, and discards results for an obsolete bearer. Safe owned deep links resume after login. | Real browser account A→B, independent and opener tabs, expired live request and login retry. |
| Readiness omitted required staff and equipment. LIVE overview only exposed part of the activity count. | Added an actionable assignment check, live bucket counts, and visible refresh failure with last-known records. | Controlled wizard-to-operation and fixed-clock dashboard browser scenarios. |
| Native Settings could show old local clocks after a zone edit, and stale save could lose user input. | A timezone-only edit displays rebased clocks and preserves instants. Stale writes keep unsaved fields and require explicit review. | API snapshot comparisons and Chromium conflict/lost-response scenario. |
| Audit references were absent from the drawer. | Request and applicable proposal IDs are available through collapsed references alongside actor, event-local time, version and diff. | Actual audit request ID and timestamp matched the API; screenshot and keyboard focus assertions. |
| Manual wizard had no dependency control before save. | Added predecessor selection and minimum gap to the Activity step using the existing planning rule schema. | Completed UI creation and the persisted dependency remained enforced through recovery and simulation. |
| The live model returned a supposed unsupported requirement describing the simulation's ordinary baseline policies. | The simulator recognizes combined preservation and rescheduling-permission clauses. Actual unsupported edits still require clarification. | Real 07 reproduction and corrected 07/08; focused positive and negative grounding cases. |
| The live planner could omit a required room in a Hebrew request containing two named placements. The incident model could write local 11:30 as 11:30 UTC. | Server-side grounding binds explicit named placements and incident time limits to the event calendar and time zone. Tests also compare intentionally wrong model output with independently parsed placements. | Live 03/05 reproductions and exact corrected reruns, plus bilingual cross-date API regression. |
| User-facing agent prose could be forced to English or lose the explicit preference during clarification. | The orchestrator passes a validated language preference to agents and narrators, persists it with existing workflows as applicable, and renders dynamic prose with direction appropriate to its content. | Sixteen controlled W1–W4 combinations and all ten real Gemini cases. |
| The open portfolio retained cached statuses after changes in another tab. | Refresh the portfolio on return to the tab or route without resetting active filters. | Cross-tab archive, rename and completion in Chromium. |
| Closing the Settings lifecycle confirmation with Escape lost keyboard focus. The breadcrumb could truncate a short page label when the first snapshot failed. | Restore focus to the lifecycle action that opened the dialog. Allow the current-page label to keep its width while the event name can shrink. | Original keyboard failure trace, corrected keyboard and lifecycle regression, and measured visible Overview label in the failed-start snapshot test. |

## Requirement verification matrix

**Verified** identifies an executed assertion. **Partial** records actual evidence and the remaining acceptance work. Prior-round evidence is identified by case ID.

| ID | Scoped screen or contract | Verified evidence and outstanding assertions |
|---|---|---|
| R5-000 | Baseline and isolation | Baseline 152 backend tests passed, six Gemini opt-in skips. Migrated test API returned `health=ok` and `ready=ready`. Browser signup showed an empty owned portfolio and no AI request. All 11 screens mapped below. Production PostgreSQL is deferred. |
| R5-001 | S01 Landing, FR-22 / T-22 | Verified public capability cards, images, anchors, separate auth links, keyboard CTA and registration at 1440×900, 1280×800, 768×1024 and 390×844. The 720×450 fallback test deliberately broke hero artwork, kept the CTA reachable, verified auth-loading and opened the owned portfolio once settled. |
| R5-002 | S02 Auth, FR-14 / T-14 | Verified signup, empty portfolio, individual inline validation, reload, separate/opener tab, duplicate login suppression, service failure/retry, mid-workspace session expiry, owned resume, unsafe-return rejection and cross-account return. API bounds 11/12/200/201 and legacy 8-character login, normalization, concurrent duplicate, wrong/unknown equivalence, password hashing and invalid/expired JWT. Sign-out clears the current tab and cache. Existing bearer tokens expire under configured policy. |
| R5-003 | S03 My Events, FR-14/20 | Five real lifecycle statuses, case-insensitive search, combined filter, true empty and no-results, foreign exclusion, visible loading and HTTP 503 retry, archived card route and equal-name ID routing. Archive cancellation and persistence in 017. An active portfolio search picked up archive, rename and completion in a second tab. |
| R5-004 | S04 Manual create, FR-01/02/03/15 | Continuous browser data entry, dependency, all five resources, two unscheduled activities, review and one persisted version. Negative wizard cover for invalid name, date, reversed time and capacity, plus manual and AI cancellation. Ten structural invalid creations were transactionally clean, including cyclic dependency. Post-creation activity/resource CRUD, genuine audit before/after and counts passed. |
| R5-005 | Readiness and activation, FR-05/20 | Direct premature/stale/duplicate activation denied. Legal validate derives READY without version or audit changes. Explicit UI activation commits once. LIVE rejects unsafe capacity, assigned deletion and window shrink. Draft capacity edit invalidates READY and repair needs validation again. Prior Round 3 locked/overlap cases rerun. |
| R5-006 | S05 DRAFT/READY Overview, FR-20/22 | Verified real checklist progression 1/6, 2/6, 4/6, 5/6 and 6/6, including correctly scheduled placement with missing required staff/equipment, actionable deep link, and validated room-only fixture without irrelevant resource requirements. Initial snapshot loading and 503 recovery returned the correct empty event with no writes. |
| R5-007 | S05 LIVE Overview, FR-20 | Six scheduled of seven records, five real incident states and three open cases, two ongoing and two upcoming at 11:00. Half-open boundaries, overnight, a different browser time zone, no-reload clock polling, stale-data disclosure and retry. Incident intake cancellation and resolution readback were exercised. |
| R5-008 | Complete/archive, FR-20 | UI explicit cancel/confirm, +1/audit, archived portfolio and read-only history. API READY→Archived and completed/archived metadata, scheduling rules, activity/resource create/edit/delete, incident intake/cancel, schedule/recovery approval, proposal rejection and outage restoration denied. Invalid/repeated transitions preserved the snapshot and audit. Round 4 verifies terminal simulation isolation. |
| R5-009 | S11 Settings, FR-01/12/20 | Invalid metadata, lifecycle and UTC-only round trip. Chromium confirmed inline invalid name, zone, range and attendance without a write, intentional clock changes in the new zone, committed response loss, stale draft rebase preserving both tabs' edits and unchanged prior ledger. A newer edit blocked an already-open archive action with 409; an absent version returned 428. API rejected invalid LIVE hours. User-uploaded cover, AI toggles and quota controls are absent from Settings. |
| R5-010 | S10 History, FR-12 / T-12 | Actual actor, stored instant, changed resource and metadata values, version sequence, request and proposal references and incident link. Origin/incident intersection, controlled local-midnight filter, retry, empty result, mobile layout and focus restoration. Round 3 outage-restoration audit rerun. |
| R5-011 | Routing and stale views, FR-14/20/22 | All seven workspace tabs and reload, legacy aliases, owned/foreign route, event switch with delayed History, and same-SPA wrong-event incident ID with a warm cache. A late LIVE snapshot across Back/Forward stayed scoped to its event. Mobile keyboard navigation and prior Round 4 pending response/account-isolation cases passed. |
| R5-012 | Authorization, FR-14 / SEC-01 | Separate owners, real viewer-owned read-only UI/API, anonymous, malformed and expired tokens, mixed resource ID, nested incident/proposal and temporary draft privacy. Browser A→B hides A data and renders literal markup as text. API capability metadata disclosed no credential for configured or unconfigured Gemini. Round 4 also exercised model context isolation against a request for another account's data. |
| R5-013 | Transactions, versions and failure integrity, FR-01/11/12/20 | Independent sessions verified one winner for same-base metadata, resource, activity and archive writes, retry after failed creation/metadata/archive and no child/audit leakage. Browser metadata lost response reconciled without a double commit. Portfolio, History and lifecycle failures recovered through visible UI. Prior approval atomicity, stale proposal and simulation isolation rerun. |
| R5-014 | UI and accessibility, FR-22 | Reviewed responsive public, LIVE overview, mobile/desktop History and incident/simulation states. The keyboard-only path ran from Landing through registration, creation, planning, Settings save, archive cancellation with restored focus, and History filtering. Six rendered text samples met 4.5:1 in Chromium. Full accessibility certification is deferred. |
| R5-015 | Controlled language policy | 015A–D passed across W1–W4 using the actual controller, solver and rendering with a test-only boundary asserting the directive. 015E/F/G preserved the same draft through explicit preference switching and resolution. 015H preserved Hebrew when retrying only the narration. |
| R5-016 | Real Gemini | Ten live cases passed current assertions. Cases 03 and 05 were reverified against hard rooms, the exact local bound, and explicit approval after their confirmed defects. See the live table. |
| R5-017 | Fresh manual operational journey | Passed in Chromium from registration through manual resource and dependency setup, plan, validation, activation, staff incident approval with durable outage, history, isolated simulation, complete/archive and cross-account denial. |
| R5-018 | Fresh AI journey, failure resilience | 018A passed from interactive clarification through human edit, explicit save, plan and activation. 018B passed with configured Gemini and empty server credential, then manual creation/scheduling/activation. Representative 018C cases covered W1 503, W2 429, W3 invalid output and real 503 recovery, and W4 controlled 429, invalid response and timeout, including narration-only retry. |
| R5-019 | Regression gates | Full backend 194 passed and six explicit live skips, with separate expanded API passes. Round 5 has 51 distinct passing controlled Chromium scenarios across whole-selection and scoped reruns. Round 3 had 31 controlled passes and three live skips; Round 4 had 71 and eight live skips. Focused browser, backend and live reruns covered the late fixes. Build, TypeScript, frontend unit tests and startup health passed. |
| R5-020 | Closure | The matrix links current runs, earlier-round regressions, real provider acceptance and application isolation evidence. Round 6/7, cloud deployment and production PostgreSQL remain deferred. |

### PRD screen trace

| Screen | Primary requirements and execution |
|---|---|
| S01 Landing | FR-22 and T-22, R5-001/014. |
| S02 Sign-in and register | FR-14 and T-14, R5-002/012/017. |
| S03 My Events | FR-14/20 and T-14/20, R5-003/008. |
| S04 Create Event | FR-01/02/03/15 and T-01/02/15, R5-004/015/016/017/018. |
| S05 Overview | FR-05/20/22 and T-05/20/22, R5-005/006/007. |
| S06 Schedule | FR-02/04/05/17 and T-02/04/05/17, R5-005/009/015/016/017, Round 3 GEO-TIMELINE and QA3-WINDOW. |
| S07 Resources | FR-03/16 and T-03/16, R5-004/005/008/017, Round 3 QA3-OUTAGE and QA3-APPROVED. |
| S08 Incidents | FR-06–12/18 and T-06–12/18, R5-010/012/015/016/017, Round 3 INC-E2E. |
| S09 Simulations | FR-13/19 and T-13/19, R5-015/016/017 and Round 4 SIM-006–019. |
| S10 History | FR-11/12 and T-11/12, R5-010/013/017. |
| S11 Settings | FR-01/12/20 and T-01/12/20, R5-008/009/013. |

FR-21 and T-21 apply to all four workflows and are covered by R5-015/016/018. The production front end and backend remain independently buildable and use the existing schema and migrations.

## Real Gemini execution

The browser ran against the configured server-side Gemini 3.5 Flash-Lite provider. The isolated batch limit was eight attempts per rolling minute and 12 per process day, with 65 seconds between consecutive batches. Failed attempts and internal budget rejection are visible in the ledger. There was no paid fallback.

| Case | Verified result | Local Playwright run |
|---|---|---|
| LIVE-R5-01 | English capacity clarification, same draft, one explicit save and reload. | Playwright JSON (`frontend/test-results/round5-language-v2-w1.json`) |
| LIVE-R5-02 | Hebrew clarification on an English brief, English answer retained Hebrew preference, explicit switch recorded, one save. | Playwright JSON (`frontend/test-results/round5-live-final-02.json`) |
| LIVE-R5-03 | Hebrew preview with the exact event-local rooms/times and two required assignments per activity, then explicit apply and one audit. | Playwright JSON (`frontend/test-results/round5-grounding-final-w2.json`) |
| LIVE-R5-04 | English override, exact equivalent schedule, preview discarded. | Playwright JSON (`frontend/test-results/round5-language-v2-w2.json`) |
| LIVE-R5-05 | Hebrew clarification and narration, exact 11:30 event-local constraint, reports/plan stayed tied to the same incident and approval committed once. | Playwright JSON (`frontend/test-results/round5-grounding-final-w3-delay.json`) |
| LIVE-R5-06 | English input/Hebrew narration, one unavailable projector unit, no invented placement lock. | Playwright JSON (`frontend/test-results/round5-language-v2-w3-equipment.json`) |
| LIVE-R5-07 | English extraction and narration. Capacity 2→1→2, all returned alternatives independently checked, isolated result. | Playwright JSON (`frontend/test-results/round5-language-final-w4-english.json`) |
| LIVE-R5-08 | Hebrew input/English narration. Equivalent checked equipment window, no locks and no commit. | Playwright JSON (`frontend/test-results/round5-language-final-w4-english.json`) |
| LIVE-R5-09 | English incident and narration, quantity 1, legal recovery and unchanged active plan. Earlier local rate limiter block; successful scoped rerun had one recovered provider HTTP 503. | Playwright JSON (`frontend/test-results/round5-language-final-w3-equipment.json`) |
| LIVE-R5-10 | English input/Hebrew narration with Hebrew direction, same quantity/window and unchanged authoritative snapshot. | Playwright JSON (`frontend/test-results/round5-language-v2-w4-hebrew.json`) |

Agent roles observed in these live calls include Event Setup, Planning, Incident Analyst, Logistics, Scenario and Impact Narrator. The ledger records model, role, outcome, duration and available input/output token counts. Selected screenshots and aggregate execution data are indexed separately.

## Execution artifacts and restart

- [Checkpoint](qa-round-5-progress.md)
- [Execution evidence and local screenshot index](qa-round-5-evidence.md)
- [Machine-readable test results](qa-round-5-results.json)
- [Local project setup](../README.md), using the existing virtual environment and frontend dependencies. The local development URL remains `http://127.0.0.1:5173`. Existing local data needs no new migration for this change.

From `backend`, run the isolated regression with `.\.venv\Scripts\python.exe -m pytest -q --tb=short --basetemp data/pytest-round5-closure --junitxml data/round5-backend-closure.xml`. From `frontend`, set `MISSIONFLOW_E2E_ROUND5=1` and use `node node_modules/@playwright/test/cli.js test e2e/qa-round5-remaining-screens.spec.ts e2e/qa-round5-language.spec.ts --project chromium --grep-invert LIVE-R5`. Use `.\e2e\run-round5-live.ps1` for paced real Gemini in a separate database. For the explicit no-key run, also set `MISSIONFLOW_E2E_NO_GEMINI_KEY=1` and select `e2e/qa-round5-ai-unavailable.spec.ts`. The test runner creates an isolated database automatically.

### Conditional settings

| Control | Status and evidence |
|---|---|
| Event time zone and local display | PASS through R5-007B and R5-009C. A zone-only edit preserves instants. An intentional clock edit changes only the requested instant. History follows the selected event zone. |
| Event-level AI toggle, quota editor and optimization weight editor | N/A. Settings exposes event details and lifecycle actions. Provider and quota configuration is server-side. |
| Uploaded covers and configurable display units | N/A. The portfolio uses labeled illustrative artwork and the workspace uses its existing units. |
| Remember me, password recovery and social login | N/A. The current authentication flow uses registration, sign-in, per-tab session storage and sign-out. |
| Persistent simulation history/templates | N/A. The existing isolated simulation result remains covered by Round 4 and R5-015/016/017. |

### Subcase evidence keys

The controlled browser reports index the actual test titles. `qa-round5-remaining-screens.spec.ts` covers the screens and user journeys. `qa-round5-language.spec.ts` covers deterministic language and provider failures. `test_qa_round5_screens.py` supplies the API, transaction and permission cases. The evidence index links the corresponding runs.

| Specification subcases | Execution references |
|---|---|
| 000A–C, 001A–C | Backend baseline, migrated browser/API startup, public CTA reproduction and correction, responsive auth/public captures. |
| 002A–E | `isolated registration`, `browser validation`, `each invalid registration field`, `unsafe return targets`, API `registration_length`, `concurrent_registration`, `eight_character_legacy_password`. |
| 003A–D | `isolated registration`, `five-status portfolio`, `active portfolio filter`, `unsafe return targets`; 017 supplies archive confirmation and readback. |
| 004A–D | 017, `wizard validation`, `resource and activity drawers`, API `structurally_invalid_creation` and `transaction_failure_rolls_back`. |
| 005A–D, 006A–B | `Overview separates scheduled placement`, 017, API `lifecycle_validation` and `ready_invalidation`. Locked, overlap and availability variants also ran in Round 3. |
| 007A–D | `LIVE workspace clock`, `next event-local day`, `LIVE polls`, `late LIVE snapshot`, and approved recovery via 017. |
| 008A–C | 017, `archive service failure`, API `lifecycle_validation`, `ready_invalidation`, `terminal_plan_and_outage_writes`; Round 4 terminal simulator cases. |
| 009A–F | `timezone-only save`, `editing a clock in UTC`, `archive service failure`, API `invalid_metadata`, `timezone_write`, `lifecycle_validation` and `two_concurrent_metadata_writes`. |
| 010A–E | `real audit details`, `History date filters`, `resource and activity drawers`, `stale History request`, 017 and Round 3 outage-restoration and approval atomicity. |
| 011A–D | 017, 018A, `late LIVE snapshot`, `stale History request`, `legacy routes stay scoped`; Round 4 pending simulation response and account isolation. |
| 012A–D | API `owner_and_viewer_scope`, `nested_incident_and_proposal_ownership`, `privacy_of_uncommitted_ai_draft`, literal markup in `stale History request`, 017, 018B, secret scan and Round 4 isolated prompt-scope boundary checks. |
| 013A–D | API `concurrent_workspace_writes`, `two_concurrent_metadata_writes`, `transaction_failure_rolls_back`; Chromium `timezone-only save`, `five-status portfolio`, `archive service failure`, `stale History request`. Prior approval rollback and Round 4 simulation isolation also ran. |
| 014A–D | Four viewport checks, short-view artwork fallback, rendered contrast, auth/wizard validation, mobile navigation, audited long content, LIVE counts and screenshot evidence. |
| 015A–H | 16 titled W1–W4 combinations plus mixed-input preference/switch cases for W1 and narration recovery for W4. |
| 016, 017, 018A–C | Ten-case real Gemini table, manual and AI journeys, configured real no-key run, W1/W2 provider failures, API `test_incident_grounding.py`, and Round 4 SIM-016/018 failures and retries. |
| 019A–D, 020A–C | Execution evidence index, scope matrix, gates, checkpoints and restart commands. |

## Closure

**Round 5 status: COMPLETE within the Round 5 scope.** The screen acceptance matrix, both new-user journeys, ten real Gemini scenarios, isolated backend and browser regressions, startup and production build have passing evidence. Some cases passed on a scoped rerun after a fix, with the earlier failure retained. Browser acceptance used Chromium. Comprehensive cross-browser, accessibility, security and load certification is deferred to Round 6, and production PostgreSQL and cloud deployment to Round 7. The existing user database remained outside the test targets. No deployment or later QA round was started.
