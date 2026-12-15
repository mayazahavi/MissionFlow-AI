# QA Round 5 checkpoint log

## A. Baseline and test isolation

- Starting state is clean `main`, commit `5633c674c4e7d1a80c0ba8a3880d77ebcbab1d07`, synchronized with the recorded `origin/main`. This round does not publish changes or start Rounds 6 or 7.
- The updated Round 5 specification and its §1.3 source-review addendum define the acceptance cases. PRD v4 and the Round 3 and 4 reports establish the existing contracts. The prior rounds’ published counts are historical.
- Backend baseline started with `python -m pytest -q --tb=short -o junit_family=xunit1 --basetemp data/pytest-round5-baseline --junitxml data/round5-backend-baseline.xml`. The repository's pytest fixture overrides the database with a temporary SQLite database and uses a test provider. The browser harness migrates a fresh dedicated SQLite database on its own ports.
- Reproduction targets include anonymous hero CTA, authentication races and mid-session expiry, whitespace-only metadata, readiness assignment accuracy, LIVE counts and refresh failure, timezone-only edits, audit references, viewer write controls, and AI response-language selection.

## B. Baseline results and first fixes

- Backend baseline completed with 152 passed and six explicit Gemini opt-in skips. XML `backend/data/round5-backend-baseline.xml`.
- Controlled Chromium baseline smoke passed four Round 3 cases and three Round 4 cases. The existing public/visual selection had seven passes and two failures (auth/calendar timeout and timeline card accessible-name assertion). They remain under investigation. Reports are in `frontend/test-results`.
- Chromium reproduced the landing hero sending anonymous visitors to sign-in. API reproduction caught whitespace-only event and venue names being accepted and versioned. The same metadata API selection passed all 11 cases after correction (`backend/data/round5-api-fixed.xml`).
- Changes in progress cover explicit response-language continuity, live session expiry and cache cancellation, role visibility, readiness, timezone-only metadata edits, and audit references. Isolated browser and real Gemini reruns are pending.

## C. Expanded execution

- Chromium passed the repaired CTA case with the original routing assertion in round5-public-fix.json. Full deterministic backend regression after the initial changes passed 163 tests with six live opt-in skips in round5-backend-regression.xml. The new API group adds concurrent registration, rollback, role boundaries and lifecycle invariants. Fixture corrections are tracked by the failed XML and subsequent reruns.
- The first real browser batch reached Gemini once. Its English case stopped before calling Gemini. Its Hebrew case failed on an incorrect test-side field name after a real successful Event Setup response. The next browser run passed LIVE-R5-01 with AI extraction, capacity clarification and explicit draft creation. LIVE-R5-02 rendered a Hebrew clarification, but the case stopped on a word-count assertion that excluded a valid three-word question. The corrected case needs a scoped rerun.
- Started all remaining paced Gemini batches and full controlled Round 3 and Round 4 browser regressions on their isolated servers. New browser coverage includes responsive public screens, identity and session handoff, stale writes, timezone readback and audit references. Final outcomes remain pending.

## D. Verified workflows and live findings

- Full controlled Chromium regressions passed Round 3 (31 passed and three intentional live skips) and Round 4 (71 passed and eight intentional live skips). Backend targeted API/simulation regression passed 100 cases. TypeScript, nine Vitest unit tests and the Vite production build passed. The isolated migrated API returned healthy and ready.
- All 16 language combinations passed in controlled Chromium across the first and corrected W4 runs. W1 ambiguity and explicit preference retention/switch passed. The full manual new-account journey passed through scheduling, activation, staff-outage approval, audit, simulation isolation, completion, archive and account separation. The actual missing-key configuration blocked both AI entry points and allowed manual creation, scheduling, validation and activation.
- Real Gemini confirmed LIVE-R5-01, 02, 04, 06, 07, 08, 09 and 10. A genuine false unsupported-requirement response for combined simulator baseline policies was reproduced with Gemini. The corrected 07/08 reruns verified updated capacity, independently checked each recovery option, and matched the original snapshot after reset.
- A closer review of the initial LIVE-R5-05 result found 11:30 local was saved as 11:30 UTC, resulting in a 14:30 local recovery. LIVE-R5-03 was nondeterministic across identical real requests, with one selecting a different room. The backend now independently grounds unambiguous bilingual time and room instructions. Six focused grounding tests passed. Exact real-provider reruns and final affected regressions are in progress. The earlier apparent 05 pass is superseded by its stronger oracle.

## E. Final acceptance work

- Ten real Gemini cases passed. The corrected 03 run applied the exact required rooms and times. The corrected 05 run verified the explicit bound at 11:30 Asia/Jerusalem and completed approval. The isolated Gemini ledger includes 50 successful attempts, three provider-error attempts and three locally blocked attempts across setup, diagnosis and reruns. Successful outputs reported 52,341 input and 11,076 output tokens.
- Targeted late browser runs passed six Round 3 and five Round 4 cases. Round 5 verified timed overview updates without reload, visible stale-cache recovery, all five incident states in the LIVE fixture, exclusion of a cancelled session, an overnight event with browser/event zones set independently, separate account roles, safe return targets, duplicate-name ID routing, local-midnight History filters, and one archive after a failed response. The incident detail cache is now keyed by both event and incident.
- Readiness was verified from 1 of 6 checks through a valid READY schedule, including an independently scheduled activity with missing staff/equipment. A READY event can be archived directly. Structural failures, nested authorization and independent-session resource, activity and lifecycle races ran against isolated SQLite.
- The consolidated verification matrix and evidence links are in qa-round-5.md and qa-round-5-evidence.md. The regression report distinguishes baseline failures, harness corrections, real provider recovery, and any mandatory assertions still lacking evidence.

## F. Closure reruns

- Full backend regression returned 194 passed and six explicit Gemini opt-in skips. Four expanded terminal lifecycle and owner/viewer API tests passed separately. All browser/API isolation remained on disposable SQLite databases.
- Fixed stale portfolio data after returning from another tab by refreshing on mount and visibility without clearing filters. The previous Chromium failure was retained. Its corrected test verified archive, rename and completion from another tab, and six rendered text samples met a 4.5:1 contrast ratio.
- The complete Round 5 controlled Chromium selection returned 46 passed and one harness failure. A one-use auth interception consumed an earlier mount request. A scoped rerun held all auth requests until the test released them. All four scoped cases passed, also covering AI draft cancellation, first-load Overview failure/recovery and invalid Settings fields.
- Production build, Playwright TypeScript, Ruff name/import checks and provider-secret scan passed. The real provider ledger includes safe error IDs, role-level latency and token counts.

## G. Round 5 complete

- Keyboard-only E2E found focus loss on Escape in the Settings lifecycle confirmation. The fix restored the trigger. The complete keyboard path, the manual lifecycle journey and archive retry all passed in the focused run. The earlier failure was retained.
- Corrected desktop breadcrumb truncation while the initial snapshot is unavailable. The final browser selection passed first-load recovery and label width, stale archive 409/428 checks with an unchanged plan/audit, and mobile History/navigation isolation. The controlled browser evidence covers 51 distinct passing scenarios across the full selection and scoped reruns. Both public capability credential-disclosure tests passed.
- The report and evidence index contain the completed acceptance matrix, real Gemini JSON and provider ledger, full backend outcome, focused browser evidence and screenshots. Browser work remained isolated. Round 6/7 and cloud deployment were not started.
