# QA Round 6 evidence

The execution records below refer to local Round 6 runs. Historical Round 5 files serve as baseline inputs. Raw screenshots, browser traces, and disposable databases stay in ignored test directories. This report includes redacted summaries and artifact names.

- Historical orphaned failures mapped to `frontend/test-results/round5-baseline-public.json`: `auth shows inline English errors and the calendar stays English under Hebrew locale` timed out; `short timeline activities stay readable without extending their duration` failed. A fresh Round 6 run is recorded separately.

## FastAPI route inventory

Local source inventory. 47 application routes including aliases and system probes. OpenAPI also exposes the documentation routes in development. Permission outcomes are tracked separately from these declarations. The header column reflects declared endpoint parameters.

| Route | Method | Declared role | Path keys | Direct headers | Response type | Handler |
|---|---|---|---|---|---|---|
| /api/v1/auth/login | POST | Public | – | – | Token | login |
| /api/v1/auth/me | GET | Authenticated | – | – | UserRead | me |
| /api/v1/auth/register | POST | Public | – | – | Token | register |
| /api/v1/event-drafts/interpret | POST | Manager | – | – | None | interpret_event |
| /api/v1/event-drafts/{draft_id} | GET | Manager | draft_id | – | None | read_draft |
| /api/v1/event-drafts/{draft_id} | PATCH | Manager | draft_id | – | None | save_event_draft |
| /api/v1/event-drafts/{draft_id}/clarify | POST | Manager | draft_id | – | None | clarify_event |
| /api/v1/events | GET | Authenticated | – | – | list[app.schemas.EventRead] | list_events |
| /api/v1/events | POST | Manager | – | Idempotency-Key | EventRead | create_event |
| /api/v1/events/{event_id} | PATCH | Manager | event_id | If-Match | EventRead | update_event |
| /api/v1/events/{event_id}/activate | POST | Manager | event_id | If-Match | EventRead | transition_event |
| /api/v1/events/{event_id}/activities | POST | Manager | event_id | If-Match | ActivityRead | create_activity |
| /api/v1/events/{event_id}/activities/validate | POST | Manager | event_id | – | ValidationResult | validate_schedule |
| /api/v1/events/{event_id}/activities/{activity_id} | DELETE | Manager | event_id, activity_id | If-Match | None | delete_activity |
| /api/v1/events/{event_id}/activities/{activity_id} | PATCH | Manager | event_id, activity_id | If-Match | ActivityRead | update_activity |
| /api/v1/events/{event_id}/archive | POST | Manager | event_id | If-Match | EventRead | transition_event |
| /api/v1/events/{event_id}/complete | POST | Manager | event_id | If-Match | EventRead | transition_event |
| /api/v1/events/{event_id}/history | GET | Authenticated | event_id | – | list[app.schemas.AuditRead] | history |
| /api/v1/events/{event_id}/incidents | GET | Authenticated | event_id | – | list[app.schemas.IncidentRead] | list_incidents |
| /api/v1/events/{event_id}/incidents | POST | Manager | event_id | Idempotency-Key | IncidentRead | create_incident |
| /api/v1/events/{event_id}/planning-rules | PATCH | Manager | event_id | If-Match | EventRead | update_planning_rules |
| /api/v1/events/{event_id}/resources | GET | Authenticated | event_id | – | list[app.schemas.ResourceRead] | list_resources |
| /api/v1/events/{event_id}/resources | POST | Manager | event_id | If-Match | ResourceRead | create_resource |
| /api/v1/events/{event_id}/resources/{resource_id} | DELETE | Manager | event_id, resource_id | If-Match | None | delete_resource |
| /api/v1/events/{event_id}/resources/{resource_id} | PATCH | Manager | event_id, resource_id | If-Match | ResourceRead | update_resource |
| /api/v1/events/{event_id}/resources/{resource_id}/outages/{incident_id}/restore | POST | Manager | event_id, resource_id, incident_id | If-Match | ResourceRead | restore_resource |
| /api/v1/events/{event_id}/schedule/plan | POST | Manager | event_id | If-Match | None | plan_schedule |
| /api/v1/events/{event_id}/schedule/proposals | GET | Manager | event_id | – | list[app.schemas.ProposalRead] | schedule_previews |
| /api/v1/events/{event_id}/simulate | POST | Manager | event_id | – | None | simulate |
| /api/v1/events/{event_id}/simulate/interpret | POST | Manager | event_id | – | None | interpret_scenario |
| /api/v1/events/{event_id}/simulate/narrate | POST | Manager | event_id | – | None | retry_narration |
| /api/v1/events/{event_id}/snapshot | GET | Authenticated | event_id | – | EventSnapshot | get_snapshot |
| /api/v1/incidents/{incident_id} | GET | Authenticated | incident_id | – | IncidentRead | read_incident |
| /api/v1/incidents/{incident_id}/analyze | POST | Manager | incident_id | – | AnalyzeResponse | interpret_incident |
| /api/v1/incidents/{incident_id}/cancel | POST | Manager | incident_id | – | IncidentRead | cancel_incident |
| /api/v1/incidents/{incident_id}/clarify | POST | Manager | incident_id | – | AnalyzeResponse | interpret_incident |
| /api/v1/incidents/{incident_id}/confirm | POST | Manager | incident_id | – | IncidentRead | confirm_incident |
| /api/v1/incidents/{incident_id}/generate | POST | Manager | incident_id | – | None | generate_incident |
| /api/v1/incidents/{incident_id}/interpret | POST | Manager | incident_id | – | AnalyzeResponse | interpret_incident |
| /api/v1/incidents/{incident_id}/proposals | GET | Authenticated | incident_id | – | list[app.schemas.ProposalRead] | list_proposals |
| /api/v1/proposals/{proposal_id}/approve | POST | Manager | proposal_id | – | ApprovalResponse | approve_proposal |
| /api/v1/proposals/{proposal_id}/explain | POST | Manager | proposal_id | – | ProposalRead | retry_explanation |
| /api/v1/proposals/{proposal_id}/reject | POST | Manager | proposal_id | – | ProposalRead | reject_proposal |
| /api/v1/schedule-proposals/{proposal_id}/approve | POST | Manager | proposal_id | – | ApprovalResponse | approve_proposal |
| /api/v1/system/capabilities | GET | Public | – | – | dict[str, object] | capabilities |
| /health | GET | Public | – | – | dict[str, str] | health |
| /ready | GET | Public | – | – | None | ready |

- Round 6 current code passed both older public/visual cases in `frontend/test-results/round6-a-public.json`. Captures and traces are under `frontend/test-results/round6-a-public/`. Frontend baseline Vitest 9/9, app and Playwright TypeScript passed, and 376 browser discovery entries across 11 files. Discovery is an inventory, not an execution count.

- `backend/data/round6-a-baseline.xml`: 198 passed and six opt-in live skips. Ten pre-existing JUnit metadata compatibility warnings.\n- Controlled smoke reports `frontend/test-results/round6-chromium-controlled-harness.json` and `frontend/test-results/round6-firefox-controlled-harness.json`: migrated SQLite health/readiness, successful signup and an empty portfolio. First WebKit smoke retained at `frontend/test-results/round6-webkit-controlled-harness.json`.

- `frontend/test-results/round6-pnpm-audit.json`: pnpm registry audit exit 0, dependencies 52 runtime and 240 dev, 292 reported total, no advisories returned. `pip check` reported no broken requirements.

- `backend/data/round6-safety-b.xml`: 77 passed, 39 deselected. Includes 21 config checks, 34 manager-route and 8 protected-read tests, issued-session account state and credential/limit checks. Route owner, foreign, and property coverage remains separately tracked.

- Python advisory artifact `backend/data/round6-pip-audit.json`: AnyIO 4.9.0 (CVE-2026-63374 and CVE-2026-64847); Starlette 0.46.2 (six distinct PyPA advisory IDs); pytest 8.4.2 dev-only (CVE-2025-71176). Findings retained for patch verification. Exact duplicated advisory rows are in the raw local file.

- `backend/data/round6-pip-audit-fixed.json`: patched AnyIO/Starlette/pytest no longer flagged. Remaining bootstrap toolchain findings are six unique advisory IDs in the new venv's bundled pip 25.0.1, including PYSEC-2026-3721. No product dependency was suppressed.

- Patched toolchain audit `backend/data/round6-pip-audit-final.json` returned zero known vulnerabilities. Patched backend focused tests `backend/data/round6-verified.xml` returned 32 passes. Patched Chromium axe and short timeline tests `frontend/test-results/round6-chromium-controlled-axe-rerun.json` returned two passes. Live W1 evidence and actual provider 503 retry are in `backend/data/round6-gemini-ledger.json`.

Live W2 corrected fixture `frontend/test-results/round6-chromium-gemini-live-b-f3f6e715ac.json`: two actual planning attempts, one bounded retry, both `AI_PROVIDER_ERROR`; the affected test stopped before preview persistence. The same seeded fixture passed the controlled preflight.

Live W3 `frontend/test-results/round6-chromium-gemini-live-c-d236316b40.json` and its failure trace show `NEEDS CLARIFICATION` and Hebrew ‘How many minutes late?’ even after the exact earliest bound assertion passed. The ledger records one successful Incident Analyst call, 2,143 input and 354 output tokens, 5,235 ms.

`frontend/test-results/round6-chromium-gemini-live-b-c9a81e0ed0.json` shows W2 returned NEEDS_CLARIFICATION after one successful real Planning Agent response (2,719 ms, 1,010 input tokens, 622 output tokens). The falsely unsupported label was ‘Preserve the AV and projector requirements’.

`frontend/test-results/round6-chromium-gemini-live-c-910da66eec.json` passed. `backend/data/round6-gemini-ledger.json` captures successful Incident Analyst, Planning, Logistics and Impact Narrator calls. Independently checked exact earliest 11:30 Asia/Jerusalem (08:30 UTC), required gap/duration, no preview mutation, explicit approval and persisted rule/audit.

Real W4 `frontend/test-results/round6-chromium-gemini-live-d-97a65b43b9.json` passed exact 2→1→2 portable-projector capacity, legal distinct alternatives, Hebrew narration with explicit `lang`, and unchanged persisted active plan after reload. Controlled W2 passed exact three placements and preserved staff/equipment requirements.

The corrected W2 browser asserted precise UTC instants for all three local slots, required rooms, exactly the stored AV/equipment allocations, English explanation, no pre-approval mutation, and exactly one approval version/audit. R3 formerly failing `INC-E2E-005` passed in `frontend/test-results/round3-round6-clarification.json`; original 30-pass/one-failure artifact retained.

`backend/data/round6-cors-a.xml` 1 pass/1 fail, failure precisely missing `Access-Control-Allow-Origin` on controlled redacted 500. All other asserted 500 properties passed before that assertion.

`backend/data/round6-full.xml`: 285 passed, 6 explicitly opted-in provider skips, exit 0. `backend/data/round6-backend-coverage.xml`: 5,056 statements / 1,636 branches; aggregate 85%. `backend/data/round6-auth-end.xml`: 6 passing exact credential/JWT and headers cases, including cases added after full collection.

`backend/data/round6-bench-cdebd2dda6.json`: warm p95 26.00ms portfolio, 30.06ms snapshot, 44.74ms edits, zero unexpected errors. Cold p95 55.40ms portfolio and 116.74ms snapshot. Per successful response: 4, 9 and 11 SQL statements respectively.

`backend/data/round6-mixed-cf8c9a815c.json` preserved as interrupted. 1 and 5 clients had zero errors. The 10-client phase had 586 successes and four concurrent timeouts around a 10,310s gap. The 20-client phase was unexecuted.

`backend/data/round6-mixed-f81ec8ce07.json` completed its 1, 5, 10 and 20 client stages. 1,200 requests at 10 clients and 2,386 at 20 clients. Zero unexpected responses, 19.55 and 39.52 requests/s, 220.27 and 414.40ms read p95, with correct final versions and History. Private Uvicorn memory at the last sampled point was 367,296,512 and 373,080,064 bytes respectively.

`backend/data/round6-contend-635adfeb06.json` records ten competing metadata writes, exactly one accepted write per version, ten safe conflicts, owned legal snapshots, and a denied foreign snapshot per pair.

`backend/data/round6-full.xml` retained PERF-01 raw data. Warm p50/p95/p99/max 9.135/20.928/27.307/28.060 ms; cold 49.077/65.808/106.931/411.923 ms. Invalid fixture rejected after 8.998 ms. Eight scaled cases remained correct, including intentional overlaps.

R6-015D actual loopback soak passed (backend/data/round6-soak-c101345255.json). First and after-idle working sets were 156.85 MB and 146.70 MB. Private memory stabilized at 364.15 MB over 60 seconds idle. CPU time was 2.78s at first sample and 31.84s after idle. This measures one bounded local soak.

R6-015B paired HTTP contention plus two competing recovery approvals passed. R6-016B all three independently authorized cap checks passed; above-cap request made no provider or solver call.

R6-020A runs 6d22811deb47-prepare and -verify both passed once (Playwright), PIDs 4024 and 14864, redacted exact state fixture backend/data/round6-restart-6d22811deb47.json.

R6-014D full local production workflow: visible portfolio card, event heading, schedule timeline and planner. Cold LCP 396–476ms; Vite main JS 467.85kB raw and 147.74kB gzip; actual browser contexts retained raw sample metrics.

Cross-engine first pass: Chromium 5/5 details, Firefox 3/5, WebKit 4/5. Successful calendar, local time-zone/stale write and late-navigation cases will not be re-run. Source for full-link WebKit keyboard navigation: https://github.com/microsoft/playwright/issues/5609.

R6-017A Chrome raw axe captures: frontend/test-results/round6-chrome-controlled-axe-workflows.json and round6-chrome-controlled-axe-workflows-rerun.json. R6-013A common Gemini transport: 72 passing boundary rows plus six passing quota oracle rerun rows.

R6-008D controlled Playwright measured 114.4 ms pending feedback during a real two-second test transport delay. The second owner’s independent versioned edit succeeded, primary before/after matched, duplicate submit produced no second request, and the one intentional retry returned a legal change. `frontend/test-results/round6-chromium-controlled-delayed-planner-final.json`.


`backend/data/round6-confirmed.xml` 387 passing, 6 explicit old live skips, 0 failures. `backend/data/round6-read-boundary.xml` nine additional passing cases after collection. `backend/data/round6-confirmed-coverage.xml` line 89.04% and branch 76.71%.


Actual NVDA Speech Viewer, installed Chrome: 'Confirm schedule changes', 'Running simulation', 'Simulation result ready. Active schedule unchanged.', 'Complete event', 'Event completed', 'Archive event', 'Event archived'. Full controlled recovery/Settings journey and the focused simulation announcement each passed on separate isolated SQLite fixtures.


R6-004B PASSED (2/2). See `backend/data/round6-parent-independent.xml` and `backend/tests/test_qa_round6_security.py`. A new SQLite connection verified both original equipment assignments after every rejected cross-event or cross-account parent reference. Production request rollback preserved the persisted records and History.

R6-011A PASSED (5/5) in `backend/data/round6-version-order.xml`. This adds the stale-first and missing-version assertions to prior race and stale-tab coverage. `git diff --check`, Ruff fatal-code checks and the synthetic scanner self-test all passed. Scanner checked 227 workspace files, 39 assets, and local commit messages.

R6-011B supplements the two earlier approval-contention variants. `backend/data/round6-outage-race.xml` passed both the restoration-versus-approval race and the sequential confirmation change/recovery revalidation. The [route inventory](qa-round-6-api-inventory.md) supplies current per-operation permission classifications.

Five R6-010C/016C assertions passed in `backend/data/round6-http-solver-closure.xml`, including a genuine CP-SAT FEASIBLE result prior to optimality proof and typed browser-readable API failures.

Added genuine mobile browser coverage for a long bilingual title, typed locked-room infeasibility and History's empty filter. Firefox passed in `frontend/test-results/round6-firefox-controlled-resume-mobile-final.json`. The first WebKit run passed the assertions; the parallel retry captured a cold lazy-load timeout and is retained for the standalone rerun.

Final complete backend results `backend/data/round6-resume-full.xml`: 417 passed, six live opt-in skips, exit 0. Coverage `backend/data/round6-resume-coverage.xml`: 4,551/5,072 lines (89.73%) and 1,279/1,642 branches (77.89%). Ten subsequent rule cases passed within `backend/data/round6-rules-oracle.xml` (24 total). Standalone WebKit mobile passed in `frontend/test-results/round6-webkit-controlled-resume-mobile-verified.json`.

New normal-browser planner SEARCH_LIMIT coverage passed in `frontend/test-results/round6-chromium-controlled-resume-boundary.json`. The exact snapshot and History stayed equal and no apply action was offered.

Browser reconciliation: 19 current Chromium passes with one retained harness failure and seven skips in `round6-chromium-controlled-resume-final.json`; repaired Chromium coverage passed in `round6-chromium-controlled-resume-coverage.json` and the standalone SEARCH_LIMIT case passed in `round6-chromium-controlled-resume-boundary.json`. Mobile native Firefox and WebKit reports each have one passing scan. Chromium instrumented 34 modules and 27 of 71 observed function entries ran in `IncidentsPage.tsx`. Synthetic bootstrap/credential tests passed 2/2 in `backend/data/round6-bootstrap-canary-confirmed.xml`. Frontend build and nine unit tests, both TypeScript gates, scoped Ruff, git whitespace, scanner, and local header-source assertions passed.

R6-002C/004A new control and lawful owner cases are recorded in `backend/data/round6-owned-write-matrix-confirmed.xml` and the sanitized [API inventory](qa-round-6-api-inventory.md). Twelve operations exercised each actor role and verified exact isolation. Current Chromium retained [an isolated synthetic History screenshot](../frontend/test-results/round6-resume-coverage-chromium/qa-round6-accessibility-R6-17f91-ry-remain-usable-on-a-phone-chromium/mobile-history-filter-empty.png).

Workflow matrix final: backend/data/round6-workflow-matrix-confirmed.xml (1 composite test PASS). Late incident defect before: backend/data/round6-late-incident-before.xml.

backend/data/round6-late-incident-after.xml: 43 passed. backend/data/round6-entity-boundaries.xml: 12 passed, fixture path errors for incident text.

backend/data/round6-boundary-ranking.xml: 3 passed, including actual Q6-E separately recomputed ranking metrics.

backend/data/round6-scoped-provider.xml: PASS. Original browser rare-state report frontend/test-results/round6-chromium-rare-states-20261218.json retained.

backend/data/round6-typed-property.xml: 7 passed. backend/data/round6-late-clarification-before.xml: 2 confirmed obsolete-response failures.

frontend/test-results/round6-chromium-rare-states-20261218-confirmed.json: 1 PASS with axe attachments. backend/data/round6-late-clarification-after.xml: 3 passed.

frontend/test-results/round6-chromium-keyboard-contrast-20261218-before.json preserves low-contrast finding. frontend/test-results/round6-webkit-keyboard-contrast-20261218-before.json 1 PASS; Chromium dialog counterpart also passed.

backend/data/round6-dec18-full.xml: 456 passed, six skipped, exit 0. backend/data/round6-dec18-coverage.xml. backend/data/round6-scoped-provider-final.xml: PASS. Browser contrast first correction report retained.

frontend/test-results/round6-chromium-final-20261218.json: 4 PASS (axe and computed contrast attachments). Current final build and frontend unit run exit 0.

frontend/test-results/round6-chromium-ai-final-20261218.json: 3 PASS. Final backend 456 PASS/6 opt-in skips, frontend 9 unit PASS, TypeScript/build PASS, Ruff fatal/current tests PASS, scanner positive+negative self-test 228 source files and 39 assets PASS. Ledger LastWriteTimeUtc 15 December, no new attempt.

Final closure screenshots (disposable test event):
- [Chromium simulation recovery and live controls](../frontend/test-results/round6-rare-confirmed-20261218/qa-round6-accessibility-R6-fcea8-review-keep-controls-usable-chromium/simulation-recovered.png)
- [WebKit keyboard focus after closing the dialog](../frontend/test-results/round6-webkit-keyboard-contrast-20261218-before/qa-round6-accessibility-R6-7e6c6-modal-in-the-browser-engine-webkit/keyboard-focus-after-dialog.png)

The 100-case verification matrix and machine-readable case register are reconciled. The register contains all 17 fixed and verified product findings, with local evidence references. Final scope limitations are in the main report.
