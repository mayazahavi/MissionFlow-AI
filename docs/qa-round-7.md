# QA Round 7 — cloud deployment and production readiness

**PASS — Round 7 deployed and verified.** All 77 mandatory acceptance rows PASS, with no unresolved P0 or mandatory P1 and no blocked or unexecuted mandatory case. The owner approved the release branch and zero-cost deployment. All four real AI workflows and actual hosted manual journey passed. No paid resources were enabled. The existing local user database was preserved. No Round 8 work.

- Public application: [MissionFlow AI](https://missionflow-web.onrender.com)
- API: [health](https://missionflow-api-yq52.onrender.com/health) and [readiness](https://missionflow-api-yq52.onrender.com/ready)
- Approved branch: [codex/qa-round-7](https://github.com/mayazahavi/MissionFlow-AI/tree/codex/qa-round-7)
- Reviewed Round 6 baseline: 25e3a016badfc1d3901f19b261ad0eff29c91520
- Both final deployed code revisions: 1b540310c856c50dc63d37c37a4e00c9d57e2414

The [77-case verification matrix](qa-round-7-verification.md) records every requirement and its evidence. The [machine-readable registry](qa-round-7-results.json) records individual attempts, defects and deployment state. See [progress](qa-round-7-progress.md), [evidence](qa-round-7-evidence.md), [cloud inventory](qa-round-7-cloud-inventory.md), and [resume](qa-round-7-resume.md).

## Actual deployment

| Component | Observed configuration and deployment |
| --- | --- |
| Render API | missionflow-api, Free Docker Web Service, Frankfurt, one instance, 512 MB RAM and 0.15 CPU shown in owner dashboard, service srv-dcip7vutlv9c738j8n4g, final Live deployment dep-dcitelbl550s73d02jkg. Start runs Alembic before one non-root Uvicorn worker. |
| Render frontend | missionflow-web, Free Static Site, service srv-dcip868n74is739ig6p0, final Live deployment dep-dcitbbjl550s73cvo26g. Frozen pnpm/Node 24 build, exact API URL, SPA rewrite, CSP and safe response headers. |
| Neon | One dedicated Free project shy-mode-67514239, PostgreSQL 16.16, Frankfurt, DB missionflow, role missionflow_owner, direct TLS, fixed 0.25 CU, idle suspension after five minutes and six-hour history window. |
| Schema | v4_operational_admission. First real managed migration took 8.516s and the idempotent repeat 1.766s. Seventeen tables, no application records before synthetic tests. Exact client TLS verified. Backend pg_stat_ssl reflects the proxy connection. |
| Repository | Both services manual deploy, previews off, exact approved release branch and code SHA. Main is unchanged. Later evidence/test-only commits do not alter the deployed code. |

Five Render build/deploy operations were used: initial API/static, API environment update, static drawer correction, API restart to align both final revisions. All succeeded. Free Hobby dashboard showed no payment card and $0 unbilled/projected cost after deployment. Included limits: 750 free instance hours, 5 GB bandwidth, 25 services, 500 pipeline minutes; earlier zero pipeline spend limit verified. Billing counters lagged actual resources (dashboard showed five services while management CLI confirmed seven, including two MissionFlow services). The API metrics showed 1 MB network usage at the observation. Five unrelated services were untouched. No service plan, payment method or paid trial was changed.

## Actual execution summary

| Execution | Actual result |
| --- | --- |
| Round 6 baseline retained | 100 scoped prior PASS; 17 prior fixes. Historical evidence kept distinct. |
| Final deterministic backend SQLite | 459 PASS, 24 explicit skips (6 opt-in real provider, 18 native PG), 0 failures, 384.91s. |
| Actual isolated PostgreSQL 16.16 | 101 critical regression PASS and 14 expanded PASS; resumed 11/13 pass, two corrected product defects and targeted rechecks. The batches overlap; counts are not summed into a unique total. Includes migration overlap, startup fail-closed, transaction/approval races, idempotency, durable quota/admission, restart, backup and restore. |
| Local validator PRD PERF-01 | With 25 activities in actual PG: 100 warm and 100 cold values, p95 2.78 ms and 20.45 ms respectively; intentional invalid overlap rejected. |
| Final frontend | Nine unit tests PASS, app and E2E TypeScript PASS, frozen pnpm install/production build PASS, corrected compiled production preview Chromium PASS. |
| Controlled local Chromium | Original batch 7 PASS; final affected existing tests 3 PASS; isolated manual hosted-harness rehearsal and compiled drawer regression 1 PASS each. |
| Hosted public | Chromium, Firefox and WebKit actual public browsers PASS for landing, keyboard, validation, 390 px responsive layout and deep-link routing, with scoped axe. Final Firefox concurrent run crashed before completing an assertion, isolated final retry PASS. |
| Hosted actual security/manual | HTTPS/HTTP redirect, TLS, exact CORS, JWT rejection, typed errors, headers, actual manual multi-activity event journey, owner/foreign boundaries, reference checks, resource assignments, lock, validate, explicit lifecycle, audit, sign-out/re-login PASS. Final compiled drawer fix retest PASS, AI-disabled UI and retry button visible, manual operations available. |
| Actual warm performance | Ten sequential owned snapshot reads, p50 132.13 ms, p95/max 180.77 ms, settings edit end-to-end 399.88 ms, all within specified engineering goals. |
| Natural cold readiness | After genuine idle, one API readiness completed 37.837s and health 200; next normal real workflow succeeded. Actual Chromium sign-in after 16+ minutes of natural inactivity recovered the owned portfolio in 39.704s, pending/disabled button verified, exactly one HTTP 200 POST, no retry and sign-out successful. Both measures are within the 120s academic recovery goal. |
| Managed DB restart | Captured five synthetic live events via production API and independent Neon connection; after backend redeploy/re-login exact API snapshot/history/incident and DB resource/activity/assignment/rule/proposal/audit hashes and versions identical. Durable 11 AI reservations and 11 execution rows retained. |
| Backup and restore | Actual local disposable PostgreSQL dump/restore with exact relational data, schema, audit and application snapshot readback; 0.375s dump / 0.485s restore. No destructive hosted restore. |
| Security scan and dependencies | Final actual 29 public static assets, 728105 bytes, zero configured secret/pattern or source-map matches. Actual provider logs all 11 request/role correlations, zero configured secret matches. Scoped secret scanner canaries with 243 workspace files and 39 local assets; severe Ruff PASS. pip-audit 64 dependencies and pnpm production audit 52 dependencies reported zero known advisories. |

No local Docker engine was available. Actual Render Docker build and healthy runtime evidence, source/context exclusion and independent PostgreSQL tests cover the deployment acceptance path. The free host does not expose a persistent image or runtime shell for separate full container-layer inspection. The code uses selective COPY and excludes private secret files and local DB artifacts.

## Real hosted Gemini verification

All four AI capabilities passed against the real configured Free project and actual deployed API, not the local controlled transport. The database and Render logs independently show the same 11 genuine successful reservations, with all six roles active. All user-facing explanations requested in Hebrew/English checked as specified. Each workflow was run individually, respecting the 65-second cooldown; actual provider limits were confirmed at 15 RPM, 250K TPM, 500 RPD. Runtime limits were 8 RPM, 125K input TPM, 24 RPD. After all four workflows, a refreshed AI Studio one-day dashboard independently reported 4/15 RPM, 6.94K/250K TPM and 11/500 RPD on the Free tier, matching the actual dispatch ledger.

| Workflow | Hosted result | Actual reservations |
| --- | --- | ---: |
| W1 Event Creator | Exact complex workshop time zone/times, room, staff role, equipment units, availability and requirements preserved, reviewed and explicitly created. | 1 |
| W2 AI Planner | Exact local slots, hard room and staff/equipment constraints, locked Gamma intact, required gap, preview isolated, English explanation, one explicit approved version/audit. First attempt failed on a real offscreen production drawer before dispatch; correction and actual rerun passed. | 3 |
| W3 Incident | Hebrew interpreted incident, absolute 11:30 local earliest start, duration/gap constraints, feasible options, explicit approval, persisted rule and stale repeat rejected. | 4 |
| W4 Scenario Simulator | Reviewed equipment 2→1→2 capacity, exact UTC/local boundaries, distinct feasible alternatives, Hebrew explanation, no active plan or history mutation on result and reload. | 3 |
| Total | All four PASS, 11 actual successful provider reservations. Five conservatively retained reservations for the B browser failure despite zero dispatch. Cumulative charge 16/24. | 11 |

Roles: event_setup (1), planning (2), logistics (2), incident_analyst (1), scenario (1), impact_narrator (4). Token usage and safe duration/correlation are recorded in the private execution ledger; they are actual provider-returned counts. No automatic fallback, paid calls, or deliberate provider exhaustion. The durable global switch closed between batches. After the final cold/browser and cost checks, the authorized production CLI enabled the gate on dedicated Neon. Independent before/after read confirmed 11 reservations and 11 execution rows unchanged, exact schema revision and direct TLS. Public AI is enabled with 8 RPM, 125K input TPM, 24 RPD; 13 app-side reservations remained in that provider day at observation. No additional Gemini dispatch during activation.

## Confirmed defects and correction

| Finding | Correction and verified outcome |
| --- | --- |
| Process-local auth/AI quotas reset on process restart | Transactional PostgreSQL reservations, per-manager/global leases and durable control gate. Cross-process/pool/restart and actual hosted ledger retained. |
| Migration startup concurrency and unbounded connection behavior | Session advisory lock across enum autocommit and bounded connection/pool/timeouts. Actual concurrent Alembic tests and managed startup/ready passed. |
| Hosting definition previously Netlify-oriented | Render Static Site and exact allowed cross-origin configuration, strict build settings, explicit SPA rewrite and security headers. Actual hosted tests passed. |
| PostgreSQL initial idempotent create could return 404 | Replaced unreliable ORM rowcount with INSERT RETURNING claim; real PG sequential and concurrent exact-key event/incident creation and SQLite checks passed. |
| Tied activity start ordering differed after restore | Stable start/code/id relationship ordering; exact restored API snapshot and hosted restarts passed. |
| Production right drawer displaced by CSS optimization | Compiled CSS merged transform/translate reset while centered Tailwind translate utilities remained. Explicit side/center dialog placement avoids conflict. Local compiled desktop/mobile geometry plus hosted corrected planner, manual and resource/history journey passed. |

Harness-only fixes include trace canary mismatch, Windows Bash startup shim, exact locator and readiness sequencing, Firefox isolated retry. Initial local Playwright default output cleanup removed historical ignored raw JSON reports. The retained HTML archives supplied 59 exact outcome summaries; the original seven-case Round 7 HTML remains complete. Tracked Round 1–6 reports were preserved. Subsequent tests used isolated output directories. Missing original JSON is an evidence limitation, not a product defect.

## Evidence files and remaining limitations

Actual raw artifacts are stored in ignored local paths; the linked registry and sanitized aggregate results are suitable for Git. No raw secrets, credentials, tokens, provider prompts or original user data are included in tracked reports.

- Backend deterministic: backend/data/round7-sqlite-release-local.xml
- Native PG: backend/data/round7-postgres-regression.xml, round7-postgres-expanded.xml, round7-postgres-fix.xml and startup/restart tests.
- Managed DB: backend/data/round7-neon-app-evidence.json, round7-neon-migration-evidence.json, round7-hosted-persistence-before.json and round7-hosted-persistence-after.json (exact equality).
- Hosted E2E: frontend/test-results/round7-hosted-manual-drawer-fixed.json and round7-hosted-final-public-security.json; Firefox final isolated retest round7-hosted-final-firefox-retest.json. Screenshots reside in the corresponding dedicated directories (landing/mobile, validated schedule, resources, history after relogin, AI disabled/retry).
- Idle UI and activation: frontend/test-results/round7-hosted-cold-frontend.json and its cold-recovered-portfolio.png; backend/data/round7-final-ai-release.json.
- Actual live provider: backend/data/round7-hosted-gemini-ledger.json and four corresponding round7-live-*.json result files. The matrix names each exact report.
- Final bundle and provider evidence: backend/data/round7-hosted-final-bundle-scan.json and round7-hosted-final-operational-evidence.json.

Academic free tier has idle sleep and finite bandwidth/build/compute allowances, not a commercial uptime commitment. Actual UI dashboards show resource caps, not a complete memory profiling trace. Historical accessibility evidence and actual three browser scoped axe checks do not constitute complete accessibility certification. Windows WebKit representative tests passed; native Safari was not available. Render free service cannot provide a local Docker layer inspection. No external load stress or paid backup/monitoring features were used.

See [actual setup, troubleshooting, cost control and recovery runbook](deployment.md). The [final checkpoint](qa-round-7-resume.md) records all 77 PASS and the verified runtime identities. The final evidence revision contains documentation and test-harness changes only, so the actual deployed production revision remains 1b540310c856c50dc63d37c37a4e00c9d57e2414. Owner review is next; no Round 8 execution or automatic merge to main.

## Post-Round 7 submission promotion

On December 19, 2026, the owner approved moving the full verified release to `main`. Both public Render services are now connected to `main` with On Commit automatic deployment enabled. The Live runtime revision for both is `6519ad89665ba8ed991e599183f32287020a54a9` (API `dep-dcjb19mq1p3s73frepb0`, static `dep-dcjb1aeq1p3s73frero0`). No application source change was required from the verified Round 7 release.

The post-promotion browser batch passed all three Chromium cases (public/mobile accessibility, HTTPS/CORS/security, and full manual event lifecycle/owner isolation). One additional real hosted Gemini draft workflow passed with HTTP 200 after the configured bounded retry (two actual provider attempts, first provider failure and second success). Draft persistence and the synthetic portfolio's unchanged event list were verified. The evidence is in `frontend/test-results/round7-submission-main.json` and `backend/data/submission-main-gemini-verification.json`. The historical four-workflow/six-role Round 7 results remain intact.

The current server-side limits are 8 RPM, 125,000 input TPM, 450 global RPD and 400 manager RPD, verified in Render after deployment. The owner dashboard reported a Free Gemini project, Render Hobby without a payment card, zero current/projected charges and zero monthly pipeline spend limit. Actual free Neon's schema and durable AI gate were confirmed. Submission site: [MissionFlow AI](https://missionflow-web.onrender.com). Submission repository: [main](https://github.com/mayazahavi/MissionFlow-AI/tree/main). Further changes to the relevant source directory on `main` automatically redeploy its service. This report-only follow-up requires no rebuild.
