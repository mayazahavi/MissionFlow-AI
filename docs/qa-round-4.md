# QA Round 4 — Simulations

This report tracks the supplied Round 4 acceptance cases against PRD v4 S09/W4. The [checkpoint log](qa-round-4-progress.md) records the implementation sequence, failure reproductions and in-flight evidence. The baseline was `d233fb2`. All browser and API exercises use isolated QA accounts and SQLite databases. PostgreSQL in production, cloud deployment and Round 5 are outside this verification.

## Evidence keys

- **Browser** · [initial controlled report](qa-round-4-evidence.md#run-round4-controlled-initial), [compound rerun](qa-round-4-evidence.md#run-round4-controlled-rerun), [broad controlled report](qa-round-4-evidence.md#run-round4-controlled-final), [targeted closure](qa-round-4-evidence.md#run-round4-browser-closure), [lifecycle and continuity](qa-round-4-evidence.md#run-round4-lifecycle-continuity), [clarification closure](qa-round-4-evidence.md#run-round4-clarification-closure).
- **Browser follow-ups** · [recovery closure](qa-round-4-evidence.md#run-round4-recovery-closure), [late regression](qa-round-4-evidence.md#run-round4-late-regression), [broad release checkpoint](qa-round-4-evidence.md#run-round4-release).
- **Final browser evidence** · [69-case Chromium run](qa-round-4-evidence.md#run-round4-final-snapshot), [four targeted follow-ups](qa-round-4-evidence.md#run-round4-last-cases), [visual and keyboard](qa-round-4-evidence.md#run-round4-visual-verification), [narration-only retry](qa-round-4-evidence.md#run-round4-narration-browser).
- **API** · [pre-fix reproduction](qa-round-4-evidence.md#run-round4-repro), [focused passing rerun](qa-round-4-evidence.md#run-round4-b), [expanded boundaries](qa-round-4-evidence.md#run-round4-backend-expanded), [full backend](qa-round-4-evidence.md#run-round4-backend-final), [arithmetic and rollback](qa-round-4-evidence.md#run-round4-integrity), [ownership and resource edge recheck](qa-round-4-evidence.md#run-round4-integrity-close), [ranking and Scenario transport](qa-round-4-evidence.md#run-round4-ranking).
- **Final backend evidence** · [complete final regression](qa-round-4-evidence.md#run-round4-backend-complete), [earlier acceptance run](qa-round-4-evidence.md#run-round4-backend-acceptance), [cross-midnight and expired token](qa-round-4-evidence.md#run-round4-temporal-closure).
- **UI** · [first integrity run](qa-round-4-evidence.md#run-round4-ui-integrity), [integrity rerun](qa-round-4-evidence.md#run-round4-ui-rerun), [full controlled Playwright report](qa-round-4-evidence.md#run-round4-final-snapshot).
- **Live** · Gemini reports [A](qa-round-4-evidence.md#run-round4-live-a), [B](qa-round-4-evidence.md#run-round4-live-b), [C](qa-round-4-evidence.md#run-round4-live-c), [D](qa-round-4-evidence.md#run-round4-live-d), [E](qa-round-4-evidence.md#run-round4-live-e), [F](qa-round-4-evidence.md#run-round4-live-f), [G](qa-round-4-evidence.md#run-round4-live-g), [H](qa-round-4-evidence.md#run-round4-live-h), [ranking and compound constraints release recheck](qa-round-4-evidence.md#run-round4-live-release).
- **Regression** · [Round 3 smoke baseline](qa-round-4-evidence.md#run-round3-round4-a-baseline), [earlier Round 3 follow-up](qa-round-4-evidence.md#run-round3-round4-regression), [full final controlled Round 3 regression](qa-round-4-evidence.md#run-round3-round4-final-regression).
- **Gemini ledger** · [Redacted provider telemetry](qa-round-4-evidence.md#gemini-provider-telemetry) contains roles, status, duration, model and token counts. Payloads and credentials are absent.
- **Latest constraint verification** · [API/JUnit](qa-round-4-evidence.md#run-round4-reviewed-facts), [controlled Chromium](qa-round-4-evidence.md#run-round4-protected-slots), [real Gemini Playwright](qa-round-4-evidence.md#run-round4-live-protected-slots), [real Gemini JSON](qa-round-4-evidence.md#run-round4-live-protected-slots).
- **Per-attempt index** · [Machine-readable case evidence](qa-round-4-results.json) maps each executed test and parameter to its source, status and report. The index retains overlapping reruns for diagnosis.

The links above open redacted run evidence in this repository. Raw reports, traces and screenshots remain in the local QA output directories. Browser reports include SHA-256 attachments constructed from event details, version, all activities/assignments, resources and effective outages, planning rules, incidents, history, and open schedule proposals. The same checks compare the decoded state field by field. The dedicated rollback test uses a fresh SQLAlchemy session. Coverage marked **NOT RUN** still needs an executable test or a matching run result.

## Requirement-by-requirement matrix

Browser cases use `frontend/e2e/qa-round4-simulations.spec.ts`. API cases use `backend/tests/test_qa_round4_simulations.py`, unless the evidence column says otherwise. Controlled interpretation replaces only the provider boundary. CP-SAT, independent verification, the database and application routes are real.

| Case | PRD / fixture | Layer and AI mode | Expected and observed | Final evidence status |
| --- | --- | --- | --- | --- |
| 000A | S09/F1 | Browser, controlled | Correct event/version, route/back/reload, no automatic scenario request | **PASS**, UI rerun |
| 000B | FR-14, S09/F5 | Browser/API | Empty portfolio. Empty event and incomplete draft show missing data. Completed and archived events support read-only analysis without changing status | **PASS**, lifecycle and continuity |
| 000C | FR-07/F1 | Chromium and typed API | Empty/whitespace blocked in the form, overlength rejected by the length limit and by the direct API, double click posts once during analysis | **PASS**, late regression |
| 001A | C1/C4/F1 | Browser, controlled and real | Innovation Room outage affects Startup and Cyber. Alternatives avoid that room/window and retain eligibility | **PASS**, Browser and Live B |
| 001B-1 | C1/F1 | Browser, controlled | 12:00–12:30 touches the prior booking endpoint. No impact | **PASS**, Browser |
| 001B-2 | C1/F1 | Browser, controlled | 10:59–11:00 affects Startup only | **PASS**, Browser |
| 001B-3 | C1/F1 | Browser, controlled | 11:00–11:01 affects Cyber only | **PASS**, Browser |
| 001B-4 | C1/F1 | Browser, controlled | 10:00–11:00 affects Startup only | **PASS**, Browser |
| 001C, 001D | C1/C4/F1 | Browser, controlled | Whole-event Main Hall outage proves infeasible. A later unused Workshop Room interval gives no effect | **PASS**, Browser |
| 002A, 002B | C2/F1, F1-C | Browser, controlled and representative real | Three direct impacts, qualified AV cover, zero start-time shift possible in F1-C | **PASS**, Browser and Live A |
| 002C, 002D | C2/F1 | Browser, controlled | Both AV staff absent means infeasible. Unassigned Alex absence means no impact | **PASS**, Browser |
| 002E | C2/F3 | API | 11:00 exactly is legal after session end. 10:59 overlap affects the assigned activity. Staff uses session occupancy in this model | **PASS**, resource edge recheck |
| 003A | C3/F2 | Browser/API, both modes | Capacity 2→1→2, two affected bookings, best returned plan moves one activity by 60 minutes | **PASS**, API and Live C |
| 003B | C3/F2 | API, typed | 09:30 parallel accepted, 13:00 parallel accepted, 10:00 parallel rejected, 10/11 stagger accepted, 12:30 parallel rejected, 11/12 stagger accepted | **PASS**, six individually named parameters in API evidence |
| 003C | C3/F2 | API | Two genuinely required units. 09:20 and 13:10 accepted. Crossing either buffer boundary by one minute rejected | **PASS**, resource edge recheck |
| 004A, 004B | C3/F2 | Browser, controlled and representative real | Temporary zero capacity yields valid alternatives outside window. Full-event outage proves infeasible | **PASS**, Browser and Live B |
| 004C | C3/F1 | Browser, controlled | Unused pool outage has no affected activities | **PASS**, broad controlled report |
| 005A, 005B, 005C | C1–C5/F1-C, F2, F1 | Browser, controlled and representative real | Compose room/staff, room/equipment, or simultaneous room losses. Only stated lunch protection. No Wi-Fi invention | **PASS**, compound rerun, Browser and Live C |
| 005D | FR-07/F1-C | Browser, controlled | Retain valid room knowledge, receive staff answer, verify compound result | **PASS**, Browser |
| 006A, 006B, 006C | FR-05/F1, F2, F4 | Browser, controlled | Distinct impossible room/staff/equipment; saved locked Panel remains fixed; valid no-impact state | **PASS**, broad and targeted closure |
| 006D | FR-05/F2 | Chromium and API, actual CP-SAT | Zero search budget yields a search-limit message, no alternative and an edit/retry action | **PASS**, API and recovery closure |
| 006E | S09/F2 | Browser, controlled | Feasible→infeasible→no-impact→feasible in the same tab. Alternatives clear on reset and stay absent for impossible/no-impact cases | **PASS**, targeted closure |
| 007A–F | FR-07/F1, F2 | Browser, controlled | Room/time, technician/time, equipment count, speaker/delay, unknown room, vague date. Each invalid review blocks Run until clarified | **PASS**, separate browser IDs |
| 007G | FR-19/F2 | Browser, controlled | Changing count 2→1 changes actual computed capacity and plan. Reset leaves state unchanged | **PASS**, UI |
| 007H | FR-07/F1, F2 | Browser, both modes | Follow-up keeps original text and reviewed facts. Repeat answers deduplicate. Timeout retains answer and a retry completes review | **PASS**, late regression. Additional same-resource and scheduling-rule retention recheck below |
| 007I | FR-07/F3 variant | Chromium and API | A time-only two-day request asks which date applies. The confirmed date binds to event-local time | **PASS**, recovery closure and 010G |
| 008A–E | FR-05/07/F2, F1 | Browser and API, controlled | Reversed, zero duration, three of two, foreign unit and outside-event inputs blocked. Typed numeric, unit-list, invalid calendar, timezone-offset and clock inputs rejected | **PASS**, Browser and final backend |
| 008F | C1/F1 | Browser, controlled | Retain requested 08:00–09:30 and apply event intersection to Opening | **PASS**, broad controlled report |
| 008G | C5/F4 | Browser, controlled | A locked Panel cannot stay in one room and move to another in the same slot. Review requires clarification | **PASS**, recovery closure |
| 008H–J | C5/F1, F2 | Browser, controlled | Contradictory order and negative delay require clarification. Complete equipment outage with both sessions fixed is infeasible | **PASS**, broad controlled report |
| 009A | FR-19/C5/F1 | Browser, controlled | Relative and absolute delay both give lower bound 09:30. All dependencies retained | **PASS**, Browser |
| 009B | FR-19/C5/F1-C | Browser, both modes | Panel earliest 11:00, Lunch protected, added 15-minute gap and original rules retained | Controlled **PASS**, Live 08 tracked below |
| 009C | C5/gap fixtures | API, typed | Gap 10 rejected, 15 and 20 accepted. Zero accepted when saved rule permits it. Stricter hypothetical 20 rejects 15 and accepts 20. Cycle rejected before search | **PASS**, final backend acceptance |
| 009D | C5/F4 | Browser, controlled | Stored lock cannot be changed. Unlocked comparison can move Panel to Room B without shifting it | **PASS**, targeted closure |
| 009E | C5/F1-C, F4 | Browser, controlled | Exact F1-C prompt preserves Lunch only. Adding a temporary Panel lock blocks the delayed plan. Removing it clears the old result and permits recovery | **PASS**, recovery closure |
| 009F | C5/F1 | Browser, controlled | Arrival at 18:00 infeasible, zero delay no impact, vague delay needs clarification | **PASS**, broad controlled report |
| 010A–D | C3/C4/F1, F2 | Browser, controlled | Decline unsupported clone attendance/capacity/feature/equipment-demand edits without converting them to outages | **PASS**, broad controlled report. Existing typed placement and outage contract is preserved |
| 010E | C1–C3/F3 | API, typed | For all three resource kinds preserve split windows and accept/reject each of the nine exact starts | **PASS**, per-clock JUnit properties |
| 010F | C1/C3/F3 | API, typed | Room/equipment setup and teardown enforce exact edges and one-minute probes. Separate 15-minute room turnaround accepts 15 and rejects 14 | **PASS**, backend acceptance |
| 010G | FR-07/F3 variant | Chromium and API | Split-day room availability, day two alone affected in the targeted browser. Cross-midnight outage affects the closing and opening bookings on both dates. Offset equivalence and DST gap/fold | **PASS**, recovery closure and temporal closure |
| 010H | C4/F3 | API, typed | Capacity 30 and missing Wi-Fi eliminate both candidates. Completing the eligible inventory permits rescheduling in the one compatible additional lab | **PASS**, backend acceptance |
| 011.1–2 | FR-09/F1, F1-C, F2 | Browser, both modes | Reconstruction and independent duration, capacity, eligibility, dependencies, uniqueness and max-three checks on every displayed option | **PASS**, Browser and passing live cases. Additional F3 fixed/extra-unit equivalence cases are below |
| 011.3–4 | FR-09/F2, F3 | Browser and solver | Partial equipment one-change witness, independent minute-grid optimum and only legal unchanged session when unaffected | **PASS**, ranking JUnit and browser reports. Extra assignment coverage is tracked in 012G |
| 011.5–6 | FR-09/10/F1/F2 | Browser/API | Titles/details use verified facts. Untrusted wrong-role extraction asks for clarification, and direct submission still fails before search | **PASS**, browser evidence and backend acceptance |
| 012A–E | FR-10/F2 | API | Exact advance/delay/absolute shift, moves, no-change and recomputed PRD weighting | **PASS**, arithmetic and rollback JUnit |
| 012F–G | FR-10/F1-C, F3 | Browser/API | Exactly three Sarah-to-Daniel replacements, unchanged clocks/rooms and positive disruption score. Equipment-only eligible reassignment and an explicitly authorized extra unit | **PASS**, four targeted browser follow-ups and backend acceptance |
| 012H–I | FR-10/F1, F2 | Browser/API | Differentiate direct impact from changed plan, preserve rank and fixed metric denominators | **PASS** in representative browser and exact arithmetic evidence. Service now ranks using full precision and rounds displayed metrics separately |
| 012J | FR-10/F2 | API, controlled | Reject unsupported numbers/percentages, unsafe markup/link, unknown internal reference and assertions that contradict the existence or rank of verified plans | **PASS**, backend acceptance. Arbitrary prose claims remain a model limitation beyond the tested patterns |
| 013A–D | C3/FR-13/F2 | Browser, both modes | Distinct #2 gives 2→1→0→1→2. Duplicate #1 does not double-count; count-only total and offset window preserve #1 | **PASS**, Browser and Live E |
| 013E | FR-13/F1-C | Browser/API | Approved Innovation + hypothetical Workshop and staff. Restored record excluded from future simulation | **PASS**, lifecycle and continuity |
| 014A | FR-13/F2, live F1-C | Browser/API | Hash across review, compute, alternatives, reset, five workspace routes, reload and new context. Active approved-outage case is separate | **PASS**, UI integrity, 019A and 013E |
| 014B | FR-13/F2 | Browser/API | Failure, ambiguity and infeasibility preserve hash. Pending result after close, navigation, reset or refresh never reappears | **PASS**, final browser suite and narration retry |
| 014C–D | FR-13/14/F2 | Browser/API | Reject forged proposal IDs, keep absence of apply UI, prove ordinary authorized approval remains separate | **PASS** for rejection/no apply; full ordinary workflow proof in SIM-019A |
| 014E, 014F | FR-13/F2 | API/DB | Separate session unchanged after a verified result and after an exception injected after solving. Simulation history optional | **PASS** for rollback, backend acceptance. History **N/A**, optional |
| 015A–C | NFR-08/F2 | Browser/API | Repeat partial, concurrent full/partial tabs, valid room edit invalidates old scenario with 409 | **PASS**, UI rerun |
| 015D–E | NFR-08/F2 | Browser/API | Version changes during narration, inventory edits, deletion, double-click, and delayed response after navigation or refresh | **PASS**, four targeted follow-ups, late regression and ownership/race JUnit |
| 016A–E | FR-08/21/F2 | Browser and transport | Bounded 503 retries, missing key, permanent 400, refusal, schema/unknown key and tool rejection, rate limits and preserved input | **PASS**, backend acceptance and browser 422/429/504 including clarification timeout |
| 016F–H | FR-08/21/F2 | API, controlled | Narration retry reuses verified data without second solver run. Unsafe output rejected. Unknown/exception classified separately | **PASS** for narration retry and CP-SAT timeout. Markup/exception in arithmetic and rollback JUnit |
| 016I | FR-08/F2 | Browser | Aborted pending request cannot resurrect prior result in this tab or another event | **PASS**, targeted closure |
| 017 | FR-19/21/F1, F1-C, F2 | Chromium, Gemini | Actual extraction and narration with independent solver checks | See live matrix below |
| 018A–D | S09/FR-22 | Chromium, controlled | Entry, review, feasible, no impact, infeasible, clarification, search limit, provider error, narration-only retry and stale result layouts | **PASS**. Search-limit and narration screenshots attached to their browser reports |
| 018E–G | A11Y-01/F2 | Chromium, controlled | Six viewport sizes, proportional comparison bars, local clocks, keyboard-run/reset, mobile menu keyboard dismissal, restored focus and text-only input | **PASS**, visual verification. Desktop, mobile and reflow visually inspected. Full assistive-technology evaluation is beyond these checks |
| 019A | W1–W4/F2 equivalent | Browser, controlled | Register to activated event, approve real outage, show overlapping hypothetical #2 and preserve audit/version | **PASS**, targeted closure |
| 019B | FR-14/NFR-04/F5 equivalent | API | No/invalid/expired token, wrong owner, foreign resource, stale review, safe absence of provider call | **PASS**, backend acceptance and temporal closure. The application has no independent read-only collaborator role or stored simulation-result route |
| 019C | AI-SEC-01/F1, F2 | Chromium and API, controlled | Harmless cross-account, key and approval request cannot expose either data or commit changes. Authorized scenario facts remain usable | **PASS**, late regression plus API/provider context. Both accounts' state hashes stayed equal |
| 019D | FR-13/14/F2 | API | Typed bypass, stale version, invalid foreign refs and forged proposal approval rejected | **PASS**, API. Prior transactional approval regressions remain separate |
| 019E | FR-14/NFR-08/F5 | Browser | Navigation inside event, cross-event pending request, logout and archive | **PASS**, targeted closure and lifecycle/continuity. API evidence covers wrong owners |
| 019F | PERF-01/25 activities | API/DB | 100 warm and 100 fresh-identity-map validations. Combined outage used real CP-SAT and kept identical authority | **PASS** · final p95 5.19 ms warm and 23.07 ms cold. Combined scenario FEASIBLE in 4,615.79 ms including API work |
| 020 | Release gate | All | Full scoped mandatory evidence plus build, typed checks and impacted suites | See closure below |

### Mandatory live Gemini browser cases

| ID | Fixture | Verified flow | Evidence |
| --- | --- | --- | --- |
| LIVE-SIM-01 | F1 | English Innovation Room, two direct activities, actual recovery and narration. Initial narration rejection resolved after verified outage facts were supplied | **PASS** · Live B |
| LIVE-SIM-02 | F1-C | Hebrew staff absence, three direct activities, legal qualified reassignment and zero-shift alternative | **PASS** · Live A |
| LIVE-SIM-03 | F2 | One unavailable unit, legal stagger, 60-minute shift, narration. The separate unrequested-lock reproduction was corrected | **PASS** · Live C and release recheck |
| LIVE-SIM-04 | F2 | Two unavailable units all day, proven infeasible and no fake plan. Deterministic diagnostic is the completion state | **PASS** · Live B |
| LIVE-SIM-05 | F1-C | Room and staff outage, preserved lunch and verified zero-time-shift plan. The final recheck recovered from one temporary narration error | **PASS** · Live C and [final real compound rerun](qa-round-4-evidence.md#run-round4-live-compound-closure) |
| LIVE-SIM-06 | F1 | Missing Hebrew talk and timing clarification, added 30-minute delay/10:30 start bound, actual recovery and narration. The final multi-turn recheck recovered from two transient narration errors | **PASS** · Live C, Live F and [clarification recheck](qa-round-4-evidence.md#run-round4-live-clarification) |
| LIVE-SIM-07 | F2 with approved #1 | Gemini recognized #2 as distinct. Combined capacity 2→1→0→1→2. Actual narration completed and authoritative hash stayed equal | **PASS** · Live E |
| LIVE-SIM-08 | F1-C | Earliest 11:00, Lunch only, mandatory 15-minute gap, actual narration and independently verified recovery | **PASS** · Live H, release recheck and final protected-slots run. Earlier intermittent omissions and transport failures remain in the failure artifacts |

## Implementation and policy

The Simulation API validates ownership, kind, quantity, effective event intersection, supported activity fields and version before running. It reconstructs and independently checks every returned alternative, differentiates search status and exposes exact deterministic capacity and impact data. It rejects saved versus proposed rule changes that form a cycle. The response token for a narration retry is signed for the current account, event and base version and expires after ten minutes. It is usable only on the read-only explanation route. No new tables or migrations are needed.

The Scenario model now separates relative/absolute speaker arrival and hypothetical no-move rules. The server computes earliest arrival from the original booking, preserving durations, activity requirements and saved constraints. Additive clarification carries reviewed changes, rules and distinct outage windows, including several windows on the same resource. The user can make a full replacement by editing and reanalyzing the original description. Unsupported capacity, attendance, feature, demand and restoration changes require clarification. The typed contract supports resource outages, schedule placements, compatible assignment changes and stricter scheduling rules.

The user-facing simulation score uses configured default weights 40/30/20/10 on changed activities, positive delay, room swaps and staff reassignment, with fixed denominators of original activity count, event span in minutes and existing assignment count. Alternatives are ranked before rounding the displayed score to two decimals. Absolute shift, equipment changes and the canonical diff break ties. Assignment-count changes use the larger of units removed and added per kind and activity. Equipment changes are displayed separately. CP-SAT uses its bounded search and operational movement penalty to generate candidates. The recommendation ranks the verified candidates actually returned.

## Defects and corrections

| Priority | Finding and cause | Correction and evidence |
| --- | --- | --- |
| P0 | The typed run accepted unknown rooms, legacy room closures on another resource kind, windows outside the event and pooled equipment with an unspecified count | Validate event membership, resource kind, interval intersection and quantity before optimization. [Initial failures](qa-round-4-evidence.md#run-round4-repro) and [passing rerun](qa-round-4-evidence.md#run-round4-b). |
| P0 | A proposed staffing substitution could omit the required role. The solver could re-add an eligible resource while leaving the wrong replacement in the plan | Validate the complete reviewed replacement list against independent role, capability and unit requirements before handing it to the solver. Explicit additional assignments remain valid when the reviewed list covers the requirements. Preserved original [failing evidence](qa-round-4-evidence.md#run-round4-backend-verified). |
| P0 | Follow-ups depended on repeated model extraction. A later response could omit a previously reviewed window on the same resource, or omit an earlier scheduling rule | Merge distinct reviewed windows, activity changes and existing rules on additive clarification. Explicit replacements use new facts. Run the shared owned-event validation again. |
| P0 | Missing review facts could be bypassed in the browser. Late responses and stale revisions could leave old results on screen | Require a real clarification answer, gate on version and reanalysis, deduplicate submits and discard canceled responses. Verify hashes after reset, switch, refresh and close. |
| P0 | Gemini could interpret preserving activities or duration as preserving exact slots, or classify minimization/retention as an unsupported edit | Ground preservation in source words about the actual placement, and make existing preservation policies explicit. [Live failure](qa-round-4-evidence.md#run-round4-live-b) and [passing retry](qa-round-4-evidence.md#run-round4-live-c). |
| P0 | Gemini intermittently omitted an explicit minimum gap or a protected activity even though the rest of its interpretation was valid | Independently ground the stated minimum gap and explicit current-slot protections. Validate the activity identities, direction and original slot. Ask for clarification if a named activity cannot be resolved or a request to keep the current slot conflicts with the stated room or clocks. [Missing-gap reproduction](qa-round-4-evidence.md#run-round4-live-narration-gate), [missing-slot reproduction](qa-round-4-evidence.md#run-round4-live-gap-retry) and [passing Gemini rerun](qa-round-4-evidence.md#run-round4-live-protected-slots). |
| P1 | Narration lacked verified outage timestamps and reviewed rule facts, and could fail after a verified compute | Supply local timestamps and confirmed rules, reject unsupported claims, and retry explanation with a short-lived signed token without rerunning the solver. [Initial live failure](qa-round-4-evidence.md#run-round4-live-f) and [passing retry](qa-round-4-evidence.md#run-round4-live-h). |
| P1 | Simulation plans lacked exact effective capacity and separate before/after disruption data | Compute each variant from the clone and independently validate and rank it before rendering. Use the same denominators across alternatives and round only the displayed score. [Exact arithmetic](qa-round-4-evidence.md#run-round4-integrity) and [ranking evidence](qa-round-4-evidence.md#run-round4-ranking). |

The controlled-browser checkpoint had 64 passes and three failures. One selector matched two History links. Two checks hit a newer hot-reloaded frontend against an older backend process during the request contract update. A fresh browser and backend run passed those three checks. A separate narration retry test initially matched the verification text in two options. Scoping it to the open option resolved the failure. The reports preserve the original failure traces.

## Execution environment and scope

- Windows PowerShell, Python 3.12.14, Node 22.24.0, pnpm 11.25.0, Chromium through Playwright, CP-SAT and fresh migrated SQLite test databases. Backend liveness and readiness each returned HTTP 200.
- Across 15 recorded live batches, Gemini 3.5 Flash-Lite processed 57 attempts. There were 50 successful provider responses and seven temporary 503s. The peak was seven attempts in a rolling minute against a harness cap of eight. Recorded token usage totaled 105,794 input and 12,379 output tokens. Attempt durations were 750–10,938 ms. The live case matrix records acceptance separately from HTTP/provider outcomes.
- The frontend typecheck, isolated Playwright spec typecheck, nine Vitest assertions, production build, secret scan and whitespace check passed. No database schema changes were needed.
- Visually inspected responsive screenshots at 1440 × 900 (`simulation-1440x900.png`), 390 × 844 (`simulation-390x844.png`) and 720 × 450 reflow (`simulation-720x450.png`). Entry (`simulation-entry.png`) and reset (`simulation-reset.png`) give separate UI evidence. The screenshots are stored with the local visual verification output. The browser test also covers 1280, 1024 and 768 widths. Formal assistive-technology evaluation remains outside this evidence.

## Reproduction commands

Use a Windows PowerShell shell from the repository root and the existing project dependencies. Install Playwright Chromium for the project or set `MISSIONFLOW_CHROMIUM_PATH` to an installed Chromium headless executable.

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pytest -q --tb=short -o junit_family=xunit1 --basetemp data/pytest-round4-final --junitxml data/round4-backend-final.xml
Set-Location ../frontend
pnpm typecheck
pnpm test
pnpm build
$env:MISSIONFLOW_E2E_ROUND4 = '1'
$env:MISSIONFLOW_E2E_REPORT_SUFFIX = 'controlled-final'
node node_modules/@playwright/test/cli.js test e2e/qa-round4-simulations.spec.ts --project chromium --grep-invert LIVE-SIM --output test-results/round4-controlled-final
```

The existing backend `.env` supplies the live Gemini configuration. The browser harness limits a run to eight attempts per rolling minute and twelve per process/day. The script splits the live suite into groups and allows the rolling window to clear. Run it independently of other Gemini QA processes.

```powershell
Set-Location frontend
& ./e2e/run-round4-live.ps1
```

For ordinary local use, restart the API and frontend in separate shells with the existing local environment and database settings. The existing database can be checked with `alembic current` and `alembic heads`. Round 4 adds no migration. A fresh or previously unmigrated database still uses the repository's normal `alembic upgrade head` workflow.

```powershell
# API shell, from the repository root
Set-Location backend
.\.venv\Scripts\python.exe -m alembic current
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# Frontend shell, from the repository root
Set-Location frontend
pnpm dev --host 127.0.0.1
```

The ordinary local site uses [port 5173](http://127.0.0.1:5173). Keep the normal servers separate from the isolated Playwright databases and ports.

## Closure

**Round 4 COMPLETE.** The simulation scenarios, their required real Gemini checks, the independent constraint and read-only checks, the impacted prior browser regression, and the production frontend build have passing evidence. Confirmed product defects and test-harness failures were reproduced, corrected and rerun. Round 5 and deployment were not started.

### Executed gates

| Gate | Actual execution and outcome |
| --- | --- |
| Backend full regression | 152 passed, six earlier opt-in Gemini tests skipped, exit 0. The final source rerun includes the explicit-slot, invalid-date, cross-midnight and expired-session probes. |
| Backend marginal cases | 11 passed in reviewed facts and four passed in temporal/security closure, exit 0. These reruns include overlapping cases and do not add to the full-suite total. |
| Round 4 controlled Chromium | 69 passed in a full snapshot run, exit 0. Two new test IDs passed in the targeted four-case run, for 71 unique controlled browser cases. The visual and protected-slot follow-ups passed separately. |
| Round 3 controlled Chromium | 31 passed and one live-only case skipped, exit 0. Includes activation, approval, inventory, restoration and timeline regressions. |
| Real Gemini | All eight required live cases have passing Chromium evidence, including verified actual narration for the feasible flows. The proven-infeasible case completed without requesting narration. |
| Build and startup | TypeScript, nine Vitest tests, Vite production build, lint, secret scan, liveness and readiness passed. |

### Verification boundaries

- The QA deployment uses isolated SQLite and Chromium. Production PostgreSQL, deployment and Round 5 remain outside this round. The ordinary user database was untouched.
- The responsive and accessibility checks are targeted browser and visual evidence. A full WCAG or assistive-technology certification is a separate evaluation.
- Recommendation ranking is deterministic among returned, verified candidates. CP-SAT is time-bounded. The small independent enumeration establishes the optimum for its test fixture, while wider workloads can yield a verified solution without a global optimality proof.
- Checked AI narration protections cover unsupported metric values, unsafe markup/links, internal references and tested status/rank contradictions. Free-form language outside those checked claims remains advisory. The measured facts, schedule feasibility and ranking come from the server.
