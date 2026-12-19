# PRD v4 requirements traceability

The [QA Round 4 verification report](qa-round-4.md) maps the Simulation workflow and supporting requirements to browser, API, solver and real Gemini evidence.

| Requirement | Implementation and evidence |
| --- | --- |
| FR-01 Event lifecycle | Owned event drafts, metadata, UTC dates and lifecycle actions. API regression and browser journey. |
| FR-02 Activity CRUD and locks | Activity drawer, schedule backlog, typed assignments and dependencies, lock and cycle enforcement. Constraint tests cover baseline locked and dependency behavior. |
| FR-03 Resources and constraints | Room/staff/equipment records, availability windows, capacity/units and assignment capabilities. Existing C1–C5 tests and resource-write regression. |
| FR-04 Timeline and conflict detail | Day, zoom, room/staff/status filters, list and timeline with diagnostics linked to records. Browser covers planner and core schedule controls. |
| FR-05 Constraint enforcement | Independent validation for every proposal and published write. Solver bounds and typed feasibility status. |
| FR-06 Incident intake | Persisted original Hebrew or English text and affected activity hint. Hebrew and browser regression. |
| FR-07 Interpretation | Structured extraction, validated IDs, clarification and editable review. Tests reject unknown IDs and require clarification. |
| FR-08 Orchestration | Six scoped roles, retries and deadlines, read-only provider access and durable trace metadata. Provider failure and mocked transport tests, plus real Gemini execution traces for all six roles. |
| FR-09 Ranked proposals | Canonical deduplication, fixed normalization, bounded search and at most three feasible options. Recovery integration tests. |
| FR-10 Comparison | Computed timing, room and assignment diff and metrics, safe explanation retry. Browser approval review. |
| FR-11 Atomic approval | Explicit apply, owner, approved kind, expiry and base version. Revalidation with hard rules and reviewed intent. Repeated approvals tested. |
| FR-12 Audit | Actor, UTC timestamp, origin, versions, object links, before/after and correlation metadata. Backend and browser history tests. |
| FR-13 Isolated simulation | Typed W4 snapshot model, deterministic impact and alternatives, no approval route. Existing and v4 isolation tests. |
| FR-14 Accounts and ownership | Registration/login/logout, manager authorization and empty owned portfolio. Cross-account requests tested. |
| FR-15 AI Event Creator | Draft extraction and clarification, preserved values, editable review and atomic save. Live structured draft extraction and fixture-based clarification and ownership checks. |
| FR-16 Resource CRUD | Availability and assignments, safety guards and audit. Live capacity downgrade and referenced deletion rejected in SQLite test. |
| FR-17 AI Planner | Planning/Logistics, CP-SAT, proposed timetable and persisted previews, explicit apply. Live Gemini preview and audited apply, plus stale/repeated approval and browser tests. |
| FR-18 Incident confirmation | Separate interpretation, confirmation, generation and compare routes. No generation before confirmation, resumable state, provider failures. |
| FR-19 AI Scenario Simulator | Typed extraction plus editable hypothesis and grounded narration. Live scenario and narration calls passed with zero plan mutation. |
| FR-20 Portfolio and lifecycle | Search/status filters, data-driven overview and activation/completion/archive. API and browser verification. |
| FR-21 Live AI behavior | Gemini REST transport and model verification utility. Missing key, retry and quota behind deterministic mock tests. Model access and live role traces verified. Billing tier and official project quotas remain unverified. |
| FR-22 UX | Shared responsive design system, explicit UI states, keyboard interaction, link-driven drilldowns, English controls and Hebrew input. Screen reader/AA audit pending. |

| Requirement | Evidence |
| --- | --- |
| NFR-01 | Constraint tests, CP-SAT integration and independent validation. |
| NFR-02 | Measured validation latency in the test ledger. |
| NFR-03 | Bounded provider and solver paths, structured timeout/quota messages and scoped retries. |
| NFR-04 | Empty account and foreign event, resource, incident, approval and simulation tests. |
| NFR-05 | Git ignore and bundle patterns scan, deliberately empty key in example and no credential sent to the frontend. |
| NFR-06 | Desktop/tablet keyboard focus checks and responsive screenshots. Formal accessibility audit pending. |
| NFR-07 | Safe request correlation and per-role execution metadata. Usage fields populated during the live Gemini run. |
| NFR-08 | Versions, PostgreSQL row lock on approval, optimistic writes and atomic audit. See test ledger for concurrency coverage. |
| NFR-09 | Default Gemini Flash-Lite and independent local usage budget. Quota owner verification pending. |
| NFR-10 | Real persistent writes and browser sign-out and re-open in the local regression. |

See [test-run ledger](../tests/test-run-ledger.md) for the dated run results. The entries above describe the earlier baseline. The Round 6 local acceptance evidence below updates the accessibility and live Gemini gates, with deployment verification separately scoped.

## Round 6 local verification

The Round 6 evidence covers the cases and scope shown in the [Round 6 report](qa-round-6.md). The [case registry](qa-round-6-results.json) records actual outcomes and unresolved requirements per case. The historical implementation links above describe prior evidence.

| PRD | Round 6 cases and current evidence |
| --- | --- |
| FR-01 | R6-011A/E, 020A, 022D. Round 5 controlled lifecycle and exact versioned audit checks. |
| FR-02 | R6-011A, 012A/B, 016. Backend constraint and activity-write tests, browser edit and locked-slot cases. |
| FR-03 | R6-012A–C, 016, 021D. Round 3 resource availability, Round 4 capacity and real Gemini W4. |
| FR-04 | R6-000B, 017A/B, 018B/C. Initial Chromium calendar and timed slot check, axe and six viewport results. |
| FR-05 | R6-012, 016, 022A. Independent validator assertions on accepted schedules, CP-SAT boundary evidence and previous recovery regressions. |
| FR-06 | R6-012E, 013B, 021C. Real Hebrew incident arrival, English controlled reports and clarification flow. |
| FR-07 | R6-006B, 012E, 013A/B, 021C. Structured grounding, typed model errors and accepted review. |
| FR-08 | R6-008, 013, 019, 021. Durable Gemini ledger and deterministic budgets, retry and concurrency tests. |
| FR-09 | R6-012D, 016, 021C/D. Controlled recovery, ranked actual alternatives and checked legality. |
| FR-10 | R6-013C, 021C/D. Browser review and verified simulation explanation with narration-only retry. |
| FR-11 | R6-011, 012D, 015B, 021B/C. Real explicit approvals, controlled before/after comparison and version conflicts. |
| FR-12 | R6-011, 015B, 019, 020A. Versioned History, role and attempt metadata, and audit validation in mixed load. |
| FR-13 | R6-006C/D, 012C, 013C, 021D. 71 controlled Round 4 checks and a real unchanged-state result. |
| FR-14 | R6-001, 003, 004. Migrated empty onboarding, scoped synthetic role checks and multi-tab browser controls. |
| FR-15 | R6-013B/D, 017E, 021A, 022D. Hebrew reviewed live draft, deterministic bilingual draft edits and manual fallback. |
| FR-16 | R6-011A, 012B/C, 018C. Controlled resource edits, capacity and approved outage/restore checks. |
| FR-17 | R6-012D/E, 016, 021B. Real exact rooms, times and saved requirements with audited apply. |
| FR-18 | R6-006C, 013B, 021C. Explicit review, generation and durable approval flow. |
| FR-19 | R6-012C, 013C, 021D. Real reviewed hypothesis and Hebrew explanation, with independent capacity and isolation checks. |
| FR-20 | R6-003D, 011E, 018, 022D. Current Round 5 filters, cache refresh, completion and archive. |
| FR-21 | R6-008A/B, 013D, 021. Four accepted real cases, persisted request budget, rate-limit checks and no-key manual operation. |
| FR-22 | R6-017, 018, 022B. Current axe, physical browser engines, responsive results and bounded NVDA observation. |
| NFR-01 / TX-01 | R6-011, 012, 015B, 016, 022A. Legal snapshot verification, race and approval results. |
| NFR-02 / PERF-01 | R6-014. Raw HTTP, validation and browser time series tracked independently. |
| NFR-03 / REL-01 | R6-008, 013, 021. Bounded work, selected failure/recovery tests and persistent ledger. |
| NFR-04 / SEC-01 / AI-SEC-01 | R6-002–006, 011. Defensive authorization, scope and typed provider boundaries. Per-route gaps stay open. |
| NFR-05 / SEC-02 | R6-005, 007, 009, 010. Local secret-pattern scan, synthetic canaries, dependency audit and safe production config. |
| NFR-06 / A11Y-01 | R6-000B, 017, 018. Axe and viewport evidence, keyboard tests, dynamic language checks and partial screen-reader evidence. |
| NFR-07 / OBS-01 | R6-007, 010, 019, 021. Safe correlation, ready/health probes, role and usage evidence. |
| NFR-08 / TX-01 | R6-004, 011, 012, 015, 020. Local SQLite versioning, audit and persistence. |
| NFR-09 | R6-008, 013D, 021. Configured model and observed limits, account-side quota review deferred. |
| NFR-10 | R6-013, 018, 020, 022. Runtime state changes, isolated browser journeys, local startup and migration. |

The [Round 6 verification matrix](qa-round-6-verification.md) maps each acceptance condition to evidence and its current status. The [API inventory](qa-round-6-api-inventory.md) records scoped API authority and the coverage boundary of the permission checks.

| Release gate | Current evidence | Outcome |
| --- | --- | --- |
| G1 · Scoped MUST checks | Deterministic API/browser runs, exact live Gemini outcomes and the complete subcase matrix. | Round 6 local gate passed (100/100). |
| G2 · Legal committed schedules | R6-011A/B races include post-commit independent validation. R6-012 and 016 independently verify legal results, boundary failures, bounded search, ranking and stale previews. | Round 6 local gate passed. |
| G3 · Data and authority boundaries | R6-004B compares actual persisted assignments with fresh connections. R6-011A/B/D cover losing requests, rollback and atomic audit. R6-020A persists authoritative state over restart. All protected route guards and scoped workflow actor combinations were exercised. | Round 6 local gate passed. |
| G4 · Explicit failure and normal provider | R6-010C verifies correlated API errors. R6-013 covers controlled failures, retry, concurrent obsolete-response corrections and normal manual recovery. R6-021 uses real Gemini; the local suite has a separate controlled mode. | Round 6 local gate passed. |
| G5 · Accessibility and live AI | R6-017/018 record axe, actual keyboard and zoom checks, measured control contrast, NVDA and three actual engines. R6-021 records the four exact provider outcomes and attempt limits. | Round 6 local gate passed with Windows WebKit's full-link navigation limitation recorded. |
| G6 · New-account operational journey | R6-018/022 use the Round 5 end-to-end journey across real engines, plus R6-020A restart and readback. | Round 6 local gate passed. |

Scoped OWASP and WCAG evidence is described in the [defensive review and browser matrix](qa-round-6.md). Hosted configuration, production PostgreSQL and rollout evidence remain in Round 7 scope.

### Round 7 interim verification (local)

Preserve all Round 1–6 requirement results. Actual PostgreSQL 16.16 isolated regression verifies critical authorization, schedule constraints, rollback, stale-version behavior, controlled four-workflow provider transport and simulation isolation. New durable quota and migration/connection recovery plus isolated backup/restore have native PostgreSQL evidence. Official Render Blueprint and local frontend build passed. Current managed Neon PostgreSQL 16.16 TLS connection verified, clean migration/idempotence and production-configured local FastAPI readiness passed. Render/Gemini Free entitlements verified. Actual Render deployment and hosted workflows remain unverified. All 77 Round 7 subcases and scope evidence are recorded in [the Round 7 matrix](qa-round-7-verification.md).

## Round 7 deployed verification

The [Round 7 matrix](qa-round-7-verification.md) and [execution report](qa-round-7.md) separate native PostgreSQL, managed Neon, controlled local tests, and actual hosted Render browser/provider evidence. The owner-approved branch was deployed and both services run reviewed code 1b540310c856c50dc63d37c37a4e00c9d57e2414.

| PRD | Round 7 current applicable evidence |
| --- | --- |
| FR-01 | R7-005A/B, 014A/C, 016A: actual hosted lifecycle, versioned audit, persisted schedules, re-login and exact readback after restart. |
| FR-02 | R7-005B, 014B, 015B: hosted activity edits/lock, manual and AI assignment, owner and stale guards; native PG transaction tests. |
| FR-03 | R7-003C, 014A/B, 015A/B/D: typed rooms, roles, equipment quantity and availability, locked placements, partial outage capacity. |
| FR-04 | R7-014B, 018A/B: actual schedule validation and responsive user journey; corrected production drawer geometry, locked schedule and timeline evidence. |
| FR-05 | R7-005A/B, 014B, 015B/C/D, 017A: CP-SAT/validator, hard constraints, independently grounded solution and illegal live write rejected. |
| FR-06 | R7-015C: true Hebrew incident intake and review in production workflow. |
| FR-07 | R7-015A/C/D, 008: real structured extraction, typed validation, confirmed facts and controlled invalid-response regressions. |
| FR-08 | R7-008A–E, 015E: all six real roles, durable shared caps and claims, exact correlated execution metadata and caged provider failures. |
| FR-09 | R7-015B/C/D, 005A: ranked feasible proposals, distinct grounded alternatives and deterministic constraints; isolated native PG regressions. |
| FR-10 | R7-015B/C/D, 014B, 018B: actual reviewed comparison, language and impact narration, explicit application controls. |
| FR-11 | R7-005A/B, 015B/C, 016A: one committed version/audit, stale repeated proposal rejection and exact restored readback. |
| FR-12 | R7-005, 014C, 016A, 019A: hosted audit, actor/correlation/version, exact history hashes and trace IDs. |
| FR-13 | R7-005D, 015D, 016A: actual simulation 2→1→2, no mutation on reload, exact persisted plan after restart. |
| FR-14 | R7-008D, 009C, 013A/C, 014A: hosted authentication, empty owned portfolio, expired/malformed/foreign and active foreign AI denied. |
| FR-15 | R7-015A, 014A: real complex event brief with confirmed staff/equipment/room and availability, draft before explicit create. |
| FR-16 | R7-003C, 005B, 014A/B, 015C/D: managed resource CRUD/assignment/capacity/outage constraints and native PG availability. |
| FR-17 | R7-015B, 017A, 018B: actual real planner, exact slots and locked Gamma, hosted verified approval and corrected drawer. |
| FR-18 | R7-015C, 005A, 016A: actual confirm-before-generation, reviewed facts and persistent recovery approval. |
| FR-19 | R7-015D, 016A: real scenario extraction and Hebrew explanation, deterministic capacity and unchanged active snapshot. |
| FR-20 | R7-014A/C: hosted portfolio, settings/resources/history, validation, activation/completion/archive and sign-out/re-login. |
| FR-21 | R7-001B/C, 008, 015A–E: existing actual Free project, eleven real model reservations, four workflows, six roles, no paid fallback. |
| FR-22 | R7-013A, 018A/B: actual three browser public navigation, scoped axe, 390px layout, drawer correction, keyboard and error feedback. |
| NFR-01 / TX-01 | R7-005, 014B, 015B/C/D: native PG races/legal schedule, actual immutable simulation and atomic approvals. |
| NFR-02 / PERF-01 | R7-017A–D: 25 activities PG p95 2.78/20.45ms, hosted snapshot 180.77ms p95/edit 399.88ms, measured natural cold API 37.837s and actual cold browser login 39.704s with one POST and no retry. |
| NFR-03 / REL-01 | R7-004C, 006, 008, 015E, 016: migration fail-closed, real startup/restart/connections, typed limits and retry. |
| NFR-04 | R7-009C, 013C, 014B: actual tenant security, expired JWT and malformed/foreign/active-gate authorization. |
| NFR-05 | R7-009B/D, 011B, 013B: backend-only secret file, actual TLS/HSTS/strict CORS, no secret in 29 served assets or logs. |
| NFR-06 | R7-013A, 018A/B: three actual browser engines, 390 px and desktop user paths, axe, prior NVDA observations. |
| NFR-07 | R7-015E, 019A: all eleven actual provider request/role trace correlations, measured token usage, safe logs and history. |
| NFR-08 | R7-004–006, 014B, 016A: real PostgreSQL serialized migration and transactions, hosted restart hashes identical. |
| NFR-09 | R7-001, 008, 015E, 017D: verified account Free quotas, global 8 RPM/125K TPM/24 RPD, durable reservation across process restart, refreshed provider dashboard 11/500 RPD, final CLI enabled with unchanged usage. |
| NFR-10 | R7-010, 011D, 014C, 016A–C: real Neon persistent schema/TLS, exact synthetic DB/API readback after restart and disposable backup/restore. |

The specialized quality/acceptance checks are indexed in the [case-by-case matrix](qa-round-7-verification.md) and dated [execution ledger](../tests/test-run-ledger.md). Actual public test scope is bounded; no formal third-party accessibility or security certification is claimed.

Round 7 final verification: 77/77 mandatory rows PASS. Actual free production AI gate enabled after final cold browser acceptance; no additional model dispatches.
