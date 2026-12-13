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

See [test-run ledger](../tests/test-run-ledger.md) for the dated run results. Live Gemini checks passed. The full accessibility checks remain open under PRD v4 release gate G5.
