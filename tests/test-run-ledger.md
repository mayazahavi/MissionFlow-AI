# MissionFlow v4 test evidence

Executed on 3 December 2026 on Windows, with Python 3.12.14 and pnpm 11.25.0. The workstation has an Intel Core i5-1135G7 with 8 logical processors. Test accounts and generated datasets were isolated from the development and legacy databases.

| Check | Observed result |
| --- | --- |
| Backend unit and API integration, `pytest -q -s` | 28 passed in 23.38 s. Coverage includes ownership, empty accounts, constraint regression, locked changes, resource safety, incident staging, explicit approval, stale replay, injected commit rollback, fabricated ID rejection, isolated simulation, idempotency and trace redaction. |
| PERF-01 | With 25 activities, 100 warm validations had p95 **2.474 ms**. 100 validations with the ORM snapshot reloaded each run had p95 **15.624 ms**. Both were below the 1 s budget. |
| Frontend, `pnpm build` | TypeScript and the production Vite build passed. |
| Frontend, `pnpm test` | 5 tests passed in 2 files. |
| Browser, `pnpm test:e2e` | 3 passed in 34.4 s. Desktop: registration from an empty portfolio, persisted draft, schedule preview and approval, activation, incident report and reload, confirmation, recovery approval, history, isolated simulation, sign-out and sign-in. Desktop and tablet: landing, keyboard focus and empty registration fields. One full-mutation tablet duplicate intentionally skipped. |
| Visual review | Inspected capture files for landing, schedule review, recovery plans and simulation. Captures are under `frontend/test-results`. The responsive checks and keyboard focus passed. A screen-reader journey and full WCAG 2.2 AA audit remain open. |
| SQLite | Fresh v4 development migration and startup passed. A backup copy of the v3 database was stamped and upgraded. Alembic detected no schema difference. User, event, activity, resource, incident, proposal and audit IDs matched the source, and SQLite reported no foreign key violations. |
| PostgreSQL 16.16 | Started a temporary native PostgreSQL instance on loopback with a random test password. The production-mode schema upgraded and matched Alembic metadata. Registration, empty owned list, UTC timestamp round trips, resource and activity persistence, readiness, activation, three audit records, missing-key response and stale concurrent write rejection passed. The native test server was stopped, and the disposable cluster and binaries were removed. |
| Local development HTTP smoke | Backend readiness at port 8000 and the landing page through Vite at port 5173 passed. The same-origin API proxy reported Gemini selected, simulated false and key unset. Test servers were stopped. |
| Secret checks | Scanned source and built HTML/JavaScript for recognizable Gemini/OpenAI key patterns. No matches after ruling out a CSS-class false positive. Verified that local env files are ignored and untracked. The mocked HTTP transport also checked that the key is in a request header and never appears in response or application logs. |
| Gemini contract and resilience | HTTPX MockTransport verified JSON Schema payload, retry on mocked 503, typed quota behavior on mocked 429, safe execution metadata and usage fields. Separate explicit mock/fixture tests exercised W1–W4. No generation request was sent to Gemini. |
| Docker and public cloud | Docker/Compose runtime is unavailable on the workstation. The Docker images were not built or booted. The frontend production assets, standalone API and native PostgreSQL were tested. Public deployment and post-deploy HTTPS checks remain open. |

The first fixture rerun found datetime normalization errors and the first browser run stopped at simulation step selection. Both were corrected and rerun. The Windows sandbox blocked local loopback for Python/Chromium, so local test execution used the approved host environment. No paid provider or public deployment was used.

## Live Gemini verification on 3 December 2026

Verified model metadata with the locally configured key. The model identified itself as `models/gemini-3.5-flash-lite` and advertised `generateContent`. The final isolated integration run made 12 successful Gemini generation calls across six roles. Provider-reported usage totaled 7,739 input tokens and 2,663 candidate output tokens in that run.

| Workflow | Observed result | Request ID |
| --- | --- | --- |
| Event Creator | Extracted the two rooms, two 45-minute activities, time zone and event hours. No committed event existed before explicit save. | `718c64b5-ea3a-46a3-856a-9cb11f6c2a58` |
| Schedule Planner | Produced a feasible preview with the exact requested room and start times. Applying it created one new version and an audit ID. | `c7f73775-6ca9-4a8b-bf06-e4496944e4be` |
| Incident Resolver | Interpreted a Hebrew report of a 30-minute speaker delay, generated three feasible recovery options and applied only the confirmed option. The locked panel was unchanged and the approval was audited. | Interpretation `d570a7f3-abee-4fec-bcc3-4e4feb18146f`, generation `eb1bddc3-373b-4b45-a654-32c0006dac7b` |
| Scenario Simulator | Interpreted a hypothetical outage for the real room, identified the affected keynote and produced an explanation. The complete event snapshot stayed identical. | Interpretation `bda61d62-545a-42ad-98a5-1e666f7897ee`, analysis `01fc0aed-57cd-4c06-b90e-caa85ed33bea` |

The first live requests exposed Gemini's output grammar complexity limit. The transport now sends a simpler grammar while local validation keeps its full value and size checks. A second run showed how model-generated recovery hints could overconstrain a confirmed incident. During recovery, those hints now affect search preferences, and confirmed incident facts and stored event rules still define the hard constraints. The final Backend regression passed all 29 tests, and the secret-pattern scan passed. The local site and updated Backend were left running for the user.

Live requests used the configured model. The project's billing tier and exact active quotas were not independently verified.

## Operational continuity verification on 5 December 2026

| Check | Observed result |
| --- | --- |
| Backend | 47 unit and API regression tests passed. Two live provider workflows were opt-in and executed separately. Regression includes consecutive approved outages, a third hypothetical outage, restoration, rejected previews, cross-room exclusivity, equal endpoints, stable draft merges and malformed-output retry. |
| Frontend | TypeScript/Vite production build and six unit tests passed. Calendar checks covered local midnight and a daylight-saving transition. |
| Browser | Six Chromium checks passed across desktop and tablet projects, with two desktop-only duplicate journeys skipped on tablet. The browser verified actual API and database writes in an isolated environment configured with the test-only AI provider. It covered registered accounts, manual creation, preview, approval, the outage timeline, restoration and the simulation workflow. A final focused rerun also passed after clearing old approval notifications on the simulation page. |
| SQLite and production configuration | Upgraded a copy of the existing database, compared existing row IDs, checked foreign keys and ran `alembic check`. Backed up the local development database, applied the migration and started the updated server. Frontend and Backend readiness returned HTTP 200. The Frontend proxy reported Gemini configured and simulated false. PostgreSQL migration SQL generated successfully. Docker and a new live PostgreSQL migration were not run for this update. |
| Credentials | The configured Gemini key remained in the ignored Backend environment file. The source and built-asset scan found no provider key patterns. |

Two live Gemini 3.5 Flash-Lite workflows passed in separate quota windows. They logged 16 successful calls across all six roles. The W1/W2 workflow used five calls for an incomplete brief, a clarification that retained four stable activities, an automatic timetable with mandatory order and cross-room exclusivity, and a grounded explanation. The W1/W3/W4 workflow used eleven calls for English and Hebrew reports, approval of the Main Hall outage, an equipment clarification on the original incident, staff unavailability and a simultaneous two-room simulation. The simulation respected the prior outage and left the event snapshot unchanged. A pre-fix diagnostic separately reproduced both time-only values failing Pydantic validation and a syntactically valid UTC interpretation of local times.

## Submission verification on 7 December 2026

| Check | Observed result |
| --- | --- |
| Backend unit and API integration | 53 passed. Three opt-in live tests ran separately. New checks covered disruption ranking, cross-room gaps, persistent scheduling requirements and their removal, stale edits, partial clarification, time zones, exact role matching, and setup-only simulation impacts. |
| Frontend | Nine unit tests passed. The TypeScript and Vite production build passed. |
| Browser end to end | 14 passed. The project skipped eight duplicate tablet journeys. The new incident journey reviewed a missing minimum gap, rejected an infeasible recovery, and removed a stored rule from Schedule. Browser automation used its isolated test server and test-only AI provider. |
| Live Gemini 3.5 Flash-Lite | Three passed, exercising the four workflows and six agent roles. Gemini extracted the mandatory 15-minute gap, and CP-SAT rejected recovery when the gap conflicted with a preserved panel. The run made 17 generation attempts, with eight as the maximum in any rolling 60 seconds and zero HTTP 429 responses. |
| SQLite and local checks | A fresh database migrated to `v4_availability`. `alembic check` reported no schema drift. Python dependency and undefined-name checks and the source/bundle secret scan passed. |
| Remaining verification | The revised flows ran on SQLite. Native PostgreSQL evidence above covers the earlier baseline. A fresh PostgreSQL and Docker production run, the full screen-reader and WCAG 2.2 AA audit, and public deployment are pending. Exact provider account quotas remain unverified. |

## Functional QA and compact Overview on 7 December 2026

60 Backend tests, nine Frontend unit tests and 15 browser checks passed. Four opt-in Gemini cases were run separately and passed across the final verified runs. Nine duplicate tablet checks were skipped by configuration. Live tests covered both supplied event briefs, a Hebrew clarification, scheduling with stored precedence and cross-room exclusivity, incident recovery and simulation. SQLite was upgraded after a checked backup and retained its existing records. The production build and credential scan passed. See [the functional QA report](../docs/functional-qa-followup.md) for findings, test details and remaining environment checks.

## Comprehensive regression on 7 December 2026

65 Backend tests, nine frontend unit tests, 16 browser checks and six separately selected live Gemini cases passed. Four browser cases passed again after the final CP-SAT domain change. The live checks covered role normalization, repeated exact scheduling after discarding a preview, confirmed IANA zones, suggested zones, ambiguous locations, event creation and previous incident and simulation workflows. Peak Gemini usage was eight attempts in a rolling minute. See [the comprehensive regression report](../docs/comprehensive-regression-followup.md).

## QA Round 6 local evidence

The [Round 6 report](../docs/qa-round-6.md) and [subcase registry](../docs/qa-round-6-results.json) are the current records. They preserve before/after failures, separate opt-in cases, artifact IDs and the final scoped acceptance outcomes.

| Run | Executed result |
| --- | --- |
| Backend full regression and coverage | 456 passes and six explicit live opt-in skips in `backend/data/round6-dec18-full.xml`. Coverage 4,615/5,088 application lines and 1,301/1,646 branches. Earlier 417-test and focused rule evidence retained. |
| Independent persisted assignment readback | 2/2, with actual request rollback on fresh sessions. Original equipment assignments and History match after each rejected request in `backend/data/round6-parent-independent.xml`. |
| Event version, approval and solver boundary | Five synchronized versioned-write cases, two recovery transaction cases, and five typed error/solver checks passed. See `round6-version-order.xml`, `round6-outage-race.xml` and `round6-http-solver-closure.xml` under `backend/data`. |
| Ordinary write permission matrix | Twelve operations exercised authorized owner, other manager, Viewer and inactive-account outcomes. All denied requests preserved both isolated snapshots and Histories. See `backend/data/round6-owned-write-matrix-confirmed.xml`. |
| Existing controlled browser regressions | 31 unique Round 3, 71 Round 4, and 51 Round 5 passes. Exact reports include explicit skips and the corrective Round 3 rerun. |
| Current Gemini acceptance | Four required cases passed with the existing Gemini model on separate disposable fixtures. The local ledger retains 15 actual attempts and 34 conservatively charged slots within the approved cumulative cap of 38. |
| Owned local workload | Warm p95 of 26.00 ms for portfolio, 30.06 ms for snapshot, and 44.74 ms for versioned metadata edits. Ten and 20 authenticated clients returned zero unexpected errors with 220.27 ms and 414.40 ms read p95. |
| Browser, responsive and accessibility | Genuine Chromium, Firefox and WebKit were exercised. Branded Chrome and Edge passed their smoke checks. All six Chromium viewport sizes passed the primary screen reflow checks. The report separates axe, browser interaction and observed NVDA speech. |
| Current Round 6 controlled browser evidence | 21 distinct Chromium cases passed across the consolidated run and exact focused reruns, with seven explicit mode skips covered separately. The mobile rare-state case also passed Firefox and WebKit. |
| 18 December final corrections | 24 distinct Chromium case types across current and preserved reports. Newly added 390px error/credential and targeted WebKit modal keyboard passed. Final 4-case axe/control/literal batch and 3-case affected AI retry/planner/recovery batch passed. |
| Final controlled provider and stale results | All four workflows exercised through the actual Gemini serialiser via offline transport; context isolation and persisted correlation verified. Obsolete incident, planner and draft responses corrected and independently rerun. |
| Final local acceptance | 100/100 scoped mandatory rows passed. Frontend TypeScript/build and nine unit cases, Ruff severe/current modules and scanner self-test passed. The detailed report records environment limits and separate future deployment evidence. |

Recorded measurements apply to this local test host. The [Round 6 evidence index](../docs/qa-round-6-evidence.md) lists ignored raw reports, redacted trace summaries and paths for reproducible checks.

## QA Round 7 — interim local checkpoint, 18 December 2026

- Actual standalone PostgreSQL 16.16 test engine, 101 critical and 14 expanded native PostgreSQL cases passed. Includes controlled transport for four AI workflows, separate durable reservations, atomic migration/concurrency, backup/restore and readiness/pool checks. Actual hosted PostgreSQL and provider entitlement pending.
- Actual complete SQLite run: 456 passed, one harness fixture mismatch, 18 explicit opt-in/skips. The trace fixture was corrected for actual SQLite and a new fail-closed test added. Two targeted cases passed; final clean full run after release changes remains pending.
- Actual controlled Chromium 7 passed; nine frontend unit tests, app and E2E TypeScript, local and synthetic Render production builds, official Blueprint schema, secret scan and severe Ruff passed.
- Neon CLI authenticated and official Codex plugin installed; Free organization and zero projects confirmed read-only. No deployments, cloud writes or live Gemini calls. See docs/qa-round-7.md and resume.

## QA Round 7 — resumed account and managed database checkpoint

- Final SQLite after all backend source changes: 459 passed, 24 explicit skips, zero failures, 384.91s. Native PG targeted regression corrected idempotent create claims, tied activity ordering and startup-failure test harness. Restored exact relational rows and app snapshot.
- Actual managed Neon Free project PG16.16, TLS, exact v4_operational_admission, migration 8.516s and repeat 1.766s, no application data. Production-configured local FastAPI readiness and health successful; protected unauthorized read and docs disabled.
- Frozen frontend install, build and E2E TypeScript passed. Backend and frontend production dependency audits returned zero known vulnerabilities. No actual hosted Render build/URL or Gemini dispatch yet; owner publication confirmation pending.

## QA Round 7 — public deployment and real workflow acceptance

- Approved branch deployed to Render Free Docker API and Static Site; same final application revision 1b54031. Five build/deploy operations, including one drawer fix and one proof-of-persistence restart. Actual managed Neon PG16, direct TLS, exact Alembic head.
- Public hosted browser smoke 3 PASS across Chromium, Firefox and WebKit; final revision Chromium/WebKit and security PASS, isolated Firefox rerun PASS after page crash. Hosted manual case after corrected drawer placement and AI disabled guard 1 PASS. Actual hosted expired JWT 401, active foreign AI 404, owner/foreign/resource invalid write unchanged.
- Eleven genuine Gemini Flash Lite successful server-side provider reservations covering all six roles; four actual hosted workflow cases PASS. B first attempt failed before dispatch due offscreen production CSS; fixed explicit placement and actual retest passed. Five attempted slots retained conservatively, total charged 16/24. No paid fallback. Actual provider metadata and log correlation verified.
- Actual native PostgreSQL 25 activity p95 warm/cold 2.78/20.45ms, hosted 10 snapshot reads p95 180.77ms and settings edit 399.88ms. Natural cold API readiness 37.837s. Exact five synthetic event API/DB hash readback after backend redeploy; 11 provider reservations and history preserved, no user data import.
- Final hosted 29 asset scan zero credential matches/maps, 11 matching provider log correlations, no configured secret matches. Actual API/DB and secret guards verified. Local frontend typecheck/build/9 unit cases, scanner/severe Ruff and SQLite 459 PASS preserved.
- Actual naturally idle Chrome sign-in PASS, 39.704s click-to-portfolio, 49.130s test, 51.126s batch; pending and disabled button, exactly one login POST 200, no repeat, signed out. Evidence frontend/test-results/round7-hosted-cold-frontend.json.
- Refreshed Free AI Studio 4/15 RPM, 6.94K/250K TPM, 11/500 RPD, matching eleven successful calls; Render Hobby no payment card, unbilled/projected $0.00. Dedicated Neon final server CLI gate enabled, exact v4_operational_admission and 11 reservations/execution rows unchanged, zero new model calls. Final 77/77 mandatory PASS.

- 2026-12-19T16:35:21.353081+00:00 — Owner-approved submission promotion: origin/main contains the complete QA Round 7 history through a305ca7 (fast-forward from 25e3a01) and release configuration commit 6519ad89665ba8ed991e599183f32287020a54a9. Both existing Render services verified branch main / autoDeployTrigger commit, same public URLs, Free Docker API and Static frontend. Actual deploys API dep-dcjb19mq1p3s73frepb0 and frontend dep-dcjb1aeq1p3s73frero0 both Live at 6519ad89665ba8ed991e599183f32287020a54a9. Render Hobby no card, $0 unbilled/projected and zero monthly pipeline spend limit; 2/500 build minutes displayed (may lag). Live configuration confirmed AI_ENABLED=true, 8 RPM, 125000 input TPM, 450 global RPD, 400 manager RPD. Actual Chromium focused regression 3 PASS (public/mobile/axe, HTTPS/CORS/security, manual event/assignment/validation/lifecycle/ownership); evidence frontend/test-results/round7-submission-main.json. Actual hosted Gemini draft request HTTP 200 in 7.219s, provider first attempt AI_PROVIDER_ERROR then automatic bounded retry ok, 757 input/335 output tokens; persisted draft readback and synthetic event portfolio unchanged; correlation ab4e6f77-b81d-4bc3-94d7-096948332fff. Evidence backend/data/submission-main-gemini-verification.json. Exact dedicated Neon TLS/schema v4_operational_admission and AI gate active. Historical 77-case QA result preserved; no application source changes or additional paid resources.
