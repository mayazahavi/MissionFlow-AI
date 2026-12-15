# QA Round 5 execution evidence

The [machine-readable results](qa-round-5-results.json) record test case names, statuses and timings. Paths in this report identify the original local captures.

## Regression gates

| Execution | Observed result | Artifact |
|---|---|---|
| Backend baseline | 152 passed, six Gemini opt-in skips | JUnit XML (`backend/data/round5-backend-baseline.xml`) |
| Backend regression after initial fixes | 163 passed, six Gemini opt-in skips | JUnit XML (`backend/data/round5-backend-regression.xml`) |
| Backend release rerun after language and grounding fixes | 177 passed, six Gemini opt-in skips | JUnit XML (`backend/data/round5-backend-release.xml`) |
| Full backend closure run | 194 passed, six Gemini opt-in skips. The first full rerun caught one clarification deduplication regression, which was corrected before the green run. | Initial JUnit XML (`backend/data/round5-backend-final.xml`), green JUnit XML (`backend/data/round5-backend-closure.xml`) |
| Expanded terminal lifecycle and ownership matrix | Four passed, including direct approval, rejection, cancellation, restoration, plan and CRUD write denial in both terminal states. | JUnit XML (`backend/data/round5-terminal-final.xml`) |
| Public AI capability metadata | Two API capability checks passed for configured and missing credentials, with no provider call or credential returned. | JUnit XML (`backend/data/round5-capabilities.xml`) |
| API and simulation selection | 100 passed | JUnit XML (`backend/data/round5-final-targets.xml`) |
| Explicit local-time, room and simulation-grounding assertions | Six passed | JUnit XML (`backend/data/round5-grounding.xml`) |
| Final incident and screen API checks | 52 passed | JUnit XML (`backend/data/round5-clarification-final.xml`) |
| Concurrent activity, resource and lifecycle mutations | Three passed | JUnit XML (`backend/data/round5-concurrent.xml`) |
| Round 3 controlled Chromium | 31 passed, three live-only skips | Playwright JSON (`frontend/test-results/round3-round5-regression.json`) |
| Round 4 controlled Chromium | 71 passed, eight live-only skips | Playwright JSON (`frontend/test-results/round4-round5-regression.json`) |
| Round 5 controlled Chromium main run | 29 passed, one test selector matched a hidden option rather than the displayed title | Playwright JSON (`frontend/test-results/round5-controlled-release.json`) |
| Round 5 complete controlled selection | 46 passed, one harness failure because a one-use `/auth/me` interception missed a subsequent mount request. The portfolio refresh and contrast tests passed. | Playwright JSON and trace index (`frontend/test-results/round5-closure.json`) |
| Round 5 focused closure | Four passed, including the corrected auth loading test, AI-draft cancellation, initial snapshot retry and invalid Settings inputs. The union is 49 unique controlled scenarios with passing evidence. | Playwright JSON (`frontend/test-results/round5-closure-targets.json`) |
| Keyboard-only focus and lifecycle | The browser reproduced focus lost on Escape. After the fix the keyboard flow, the manual journey and archive failure retry all passed. One distinct scenario added. | Reproduction (`frontend/test-results/round5-keyboard-focus.json`), corrected Playwright JSON (`frontend/test-results/round5-keyboard-final.json`) |
| Final browser acceptance | Three passed. Includes initial snapshot and breadcrumb display, cross-tab stale archive, mobile route and History isolation. The stale archive case adds one distinct scenario, for a total of 51 unique controlled Chromium passes across the closure runs. | Playwright JSON (`frontend/test-results/round5-last-acceptance.json`) |
| Round 5 independent full journeys | Both manual and AI journeys passed | Playwright JSON (`frontend/test-results/round5-workflow-f.json`) |
| Event-scoped incident cache and regression | Three targeted tests passed | Playwright JSON (`frontend/test-results/round5-event-scope.json`) |
| History, readiness, owned return route and manual journey | Four targeted tests passed | Playwright JSON (`frontend/test-results/round5-final-edges.json`) |
| Controlled provider failure, complete LIVE fixture and viewer browser | Three targeted tests passed | Playwright JSON (`frontend/test-results/round5-acceptance-edges.json`) |
| Archive retry | One targeted browser test passed | Playwright JSON (`frontend/test-results/round5-failure-final.json`) |
| Workspace mutations, form validation and route aliases | Three passed. | Playwright JSON (`frontend/test-results/round5-screen-closures.json`) |
| Late workspace response and wizard rejection | Delayed snapshot across browser history passed. The wizard's validation/cancellation test passed after fixing a test locator that lost its match when the error text was injected. | Navigation report (`frontend/test-results/round5-navigation-forms.json`), wizard rerun (`frontend/test-results/round5-wizard-corrected.json`) |
| Cross-tab portfolio reproduction and rendered contrast | Chromium reproduced a stale filtered portfolio after the editor tab archived an event. The six sampled text colors passed a 4.5:1 contrast check. | Reproduction JSON (`frontend/test-results/round5-portfolio-accessibility.json`) |
| Late affected Round 3 and 4 checks | Six Round 3 and five Round 4 tests passed | Round 3 JSON (`frontend/test-results/round3-round5-language-final.json`), Round 4 JSON (`frontend/test-results/round4-round5-language-final.json`) |
| Missing Gemini key | The real provider returned unavailable for W1 and W2, and the manual journey reached LIVE | Playwright JSON (`frontend/test-results/round5-no-key-final.json`) |
| Frontend | Nine Vitest tests passed, TypeScript app and e2e type checks passed, production Vite build passed, no provider key signature in the bundle | Local command results |
| Backend tooling | Ruff unused-import/name checks passed, migrated SQLite startup returned healthy and ready | Local command results |

Full browser reports, traces, screenshots, SQLite fixtures and JUnit XML remain in the local QA workspace. The published results use only case identifiers, outcomes and timings.

## Final command accounting

Commands were executed on Windows in the corresponding project directory. Playwright JSON includes the UTC start timestamp, duration and counters. Pytest XML includes the invocation timestamp and individual cases. The main and scoped reports retain their original exits.

| Directory | Command and mode | Outcome |
|---|---|---|
| `backend` | `.\.venv\Scripts\python.exe -m pytest -q --tb=short --basetemp data/pytest-round5-closure --junitxml data/round5-backend-closure.xml` | Exit 0. 194 passed, 6 explicitly opted out of Gemini. |
| `backend` | `.\.venv\Scripts\python.exe -m pytest -q --tb=short --basetemp data/pytest-round5-terminal-final --junitxml data/round5-terminal-final.xml tests/test_qa_round5_screens.py -k 'terminal or lifecycle_validation or owner_and_viewer'` | Exit 0. Four passed, reported separately from the full run, with overlapping lifecycle and ownership coverage. |
| `frontend` | `MISSIONFLOW_E2E_ROUND5=1`, report suffix `closure`. `node node_modules/@playwright/test/cli.js test e2e/qa-round5-remaining-screens.spec.ts e2e/qa-round5-language.spec.ts --project chromium --grep-invert LIVE-R5 --output test-results/round5-closure` | Started 14 December at 04:43 Asia/Jerusalem. Exit 1. 46 passed, one harness failure. |
| `frontend` | Same Round 5 mode, suffix `closure-targets`. Same specs with `--grep 'public artwork failure\|failed first snapshot\|invalid Settings fields\|can be cancelled' --output test-results/round5-closure-targets`. | Started 14 December at 04:48 Asia/Jerusalem. Exit 0. Four passed, two overlapped the complete selection. |
| `frontend` | Controlled Round 3 and Round 4 by their `MISSIONFLOW_E2E_ROUND3` or `MISSIONFLOW_E2E_ROUND4` flags and Chromium project. Each retained its named JSON and separate output directory. | Exit 0 for both full controlled suites. 31 + 71 passed. 3 + 8 live-only skips. |
| `frontend` | `run-round5-live.ps1` with bounded batch names and scoped case IDs. Exact model and attempts in the ledger. | Ten live case acceptances across successful batches. Failed attempts and scoped retries remain in the published results. |
| `frontend` | `npm run build`. Standalone tests/config with `node node_modules/typescript/bin/tsc --noEmit --target ES2022 --module ESNext --moduleResolution bundler --strict --skipLibCheck --types node playwright.config.ts` plus `e2e/*.ts`. | Both exit 0. Vite generated the production bundle. |
| Repository root | `powershell -NoProfile -ExecutionPolicy Bypass -File tests/secret-scan.ps1` | Exit 0 after the final production build. |

## Screenshots inspected

- Registration at 390×844 (`frontend/test-results/round5-remaining-a/qa-round5-remaining-screen-b47d2-anding-and-auth-fit-390×844-chromium/register.png`)
- Settings mutation and History audit references (`frontend/test-results/round5-workflow-c/qa-round5-remaining-screen-57b01-base-and-real-audit-details-chromium/history-audit.png`)
- LIVE overview with independently checked activity counts (`frontend/test-results/round5-workflow-d/qa-round5-remaining-screen-4c161-en-intervals-and-event-zone-chromium/overview-live-at-1100.png`)
- Staff outage approval in the continuous manual journey (`frontend/test-results/round5-workflow-d/qa-round5-remaining-screen-a0e59-ated-simulation-and-archive-chromium/incident-approval.png`)
- Real Gemini simulation with reduced projector capacity and English override (`frontend/test-results/round5-language-final-w4-english/qa-round5-language-Real-Ge-9f4b8-olated-solver-and-narration-chromium/simulation-result.png`)
- Five real portfolio statuses in the controlled browser (`frontend/test-results/round5-closure/qa-round5-remaining-screen-6638c--and-loading-error-recovery-chromium/five-status-portfolio.png`)
- Overview with a failed first snapshot and an unclipped breadcrumb (`frontend/test-results/round5-last-acceptance/qa-round5-remaining-screen-a0618--the-correct-empty-overview-chromium/overview-snapshot-error.png`)

## Real Gemini attempt ledger

Read-only query of the isolated browser databases' `ai_executions` tables. Each row represents an attempt recorded by the application, including a locally blocked attempt when applicable. Counts include failed runs and scoped reruns. Token totals cover attempts where Gemini supplied usage.

| Batch | Outcome counts | Input tokens | Output tokens |
|---|---|---:|---:|
| initial W1 | 1 success | 730 | 276 |
| language-v2 W1 | 3 successes | 2,396 | 1,074 |
| language-v2 W2 | 6 successes, 1 provider error | 5,651 | 2,147 |
| language-v2 W3 delay | 5 successes | 6,131 | 716 |
| language-v2 W3 equipment | 7 successes, 1 provider error, 3 local rate-limit blocks | 7,645 | 1,392 |
| language-v2 W4 English | 3 successes | 3,455 | 479 |
| language-v2 W4 Hebrew | 2 successes | 2,152 | 352 |
| live-final 02 | 3 successes | 2,776 | 1,149 |
| language-final W2 | 3 successes | 2,813 | 700 |
| language-final W3 equipment | 5 successes, 1 provider error | 4,782 | 567 |
| language-final W4 English | 4 successes | 4,372 | 781 |
| grounding-final W2 | 3 successes | 3,245 | 794 |
| grounding-final W3 delay | 5 successes | 6,193 | 649 |

The ledger shows actual Gemini responses even when a browser assertion failed after the provider call. Browser pass criteria and the corrected outcome of the 03 and 05 grounding cases are listed in [the verification report](qa-round-5.md).

Across these batches the application recorded 56 attempts or local blocking decisions. There were 50 successes, three provider errors, and three local rate-limit blocks. Gemini reported 52,341 input and 11,076 output tokens.

The ledger contains 32 application request IDs and one model, `gemini-3.5-flash-lite`. Each of the three provider-error attempts was followed by a successful call under the same request and role. Three other attempts were blocked locally with `AI_RATE_LIMIT`. First and last ledger entries were on 14 December 2026 at approximately 00:01 and 04:12 Asia/Jerusalem time.

| Agent role | OK / provider error / locally blocked | Median successful latency (range), ms | Input / output tokens |
|---|---:|---:|---:|
| Event Setup | 7 / 0 / 0 | 2,047 (1,656–5,891) | 5,902 / 2,499 |
| Planning | 9 / 0 / 0 | 4,047 (922–9,125) | 10,017 / 2,205 |
| Incident Analyst | 7 / 0 / 0 | 3,828 (1,547–13,703) | 10,444 / 1,482 |
| Logistics | 8 / 1 / 1 | 3,203 (719–4,688) | 11,950 / 1,394 |
| Scenario | 5 / 0 / 0 | 1,641 (1,375–5,921) | 6,984 / 668 |
| Impact Narrator | 14 / 2 / 2 | 2,446 (860–4,046) | 7,044 / 2,828 |
