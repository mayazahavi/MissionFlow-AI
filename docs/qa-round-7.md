# QA Round 7 — cloud deployment and production readiness

**Status: IN PROGRESS / RENDER PUBLICATION APPROVAL PENDING.** The reviewed Round 6 baseline is 25e3a016badfc1d3901f19b261ad0eff29c91520. Account-specific free entitlements for Render, Neon and Gemini are verified. One new dedicated Neon Free PostgreSQL project was created, migrated and verified using the real connection. Render services, public URLs, hosted Docker and real hosted Gemini workflows remain pending the owner's explicit approval of the release branch and publication under specification section 3.3. No paid services or live Gemini request have been used in Round 7.

See the [77-case matrix](qa-round-7-verification.md), [machine-readable results](qa-round-7-results.json), [progress](qa-round-7-progress.md), [evidence](qa-round-7-evidence.md), [cloud inventory](qa-round-7-cloud-inventory.md), and [resume instructions](qa-round-7-resume.md).

## Actual local verification to date

| Execution | Observed |
| --- | --- |
| Round 6 preserved baseline | 100/100 prior scoped PASS; all handoff files present, 17 prior verified defects. |
| Critical SQLite baseline | 18 passed; no actual Gemini. |
| Frontend baseline | 9 unit tests, both TypeScript gates and production build passed. |
| Official Render Blueprint | Official JSON Schema validated the two-service configuration. |
| Render frontend build | Build with synthetic HTTPS origin passed, decoded CSP and exact API URL in compiled JS verified. No hosted URL is implied. |
| PostgreSQL engine | Genuine PostgreSQL 16.16, official downloaded archive SHA-256 verified, isolated dedicated loopback database. |
| PostgreSQL critical regression | 101 passed, 28 deselected explicitly, including authority, independent transaction rollback, conflicts, late provider results and simulation. |
| PostgreSQL expanded suite | 14 passed, including fresh/idempotent migrations, exact prior-schema records, two concurrent Alembic processes, actual PostgreSQL quota and leases, controlled provider workflows, connection pool/recovery and isolated native pg_dump/pg_restore. |
| Current final SQLite full regression | 459 passed, 24 explicit skips (six live opt-ins and 18 PG-only), zero failed, 384.91s. Earlier harness mismatch corrected; intermediate full run 458 passed. |
| Controlled Chromium regression | 7 passed, 55.3 seconds, including startup, account separation, draft retry, exact schedule, Hebrew incident, simulation and mixed-language recovery. |
| Final local static gates | Frozen pnpm install and production build passed; current app/E2E TypeScript, nine unit cases, secret scanner with canaries (241 files/39 assets) and severe Ruff passed. pip-audit 64 packages and pnpm production audit 52 dependencies reported zero known advisories. |
| Native PG additional cases | 11/13 initial passes, two product defects fixed and rechecked; targeted 3 passes plus corrected startup harness 1 pass. Backup/restore with exact app snapshot, activity ordering, PG idempotent concurrent requests, startup fail closed and restart verified. |
| Native PG PERF-01 | 25-activity validator 100 warm/100 cold samples, p95 2.78/20.45 ms below 1s; intentional overlaps rejected. |
| Actual managed Neon PG | PostgreSQL 16.16 Frankfurt, dedicated role/database, direct client TLS true. Fresh migration 8.516s and idempotent re-run 1.766s, exact v4_operational_admission head, 17 tables with zero user/domain rows. Production-configured local FastAPI connected to real Neon: health/ready 200, docs/OpenAPI 404, unauthorized events 401. No user data imported. |

These are genuine local executions with PostgreSQL or SQLite as specified. Controlled provider transport used synthetic prompts and no Gemini API calls. Round 6's four prior live outcomes remain historical only.

## Threat model and release controls

| Threat / asset | Existing and added safeguard | Required remaining evidence |
| --- | --- | --- |
| Public signup, credentials, password hashing | Server-side hashing, typed limits and generic absent-account verification. PostgreSQL serialized durable account/client/global admission, hashed account/client identifiers and bounded leases; socket peer, no untrusted forwarded headers. | Actual hosted login/sign-up, account separation, proxy behavior and free-instance resource profile. |
| Tenant isolation, unauthorized write, version/audit integrity | Owner-scoped route access, stale-version checks, independent approvals, transaction rollback, actual PostgreSQL critical regression. | Hosted owner/other account denial and exact snapshot/audit evidence. |
| AI cost abuse, crashed jobs or overlapping rollout | Transactional PostgreSQL pre-dispatch reservation with server clock, global and manager policy, minute token/request and Pacific day quota, bounded workflow leases and persisted global switch. Production opt-in defaults off and the database gate starts disabled. | Actual current project entitlement and lower free quota configuration; hosted provider verification only after approval. |
| Migration concurrency/partial startup | Session advisory lock surviving enum autocommit, bounded database timeouts, readiness tied to exact head, startup runs migration first. | Render Docker actual build/startup and managed database TLS. |
| Cold/free-tier resource limits | Bounded DB pool, solver cap and no idle keep-alives, readiness checks, explicit provider retries. | Verify hosted warm/cold timing, memory and real remaining quotas. |
| Secret exposure and supply chain | Server-only JWT/DB/Gemini, production diagnostics off, local secret scan, isolated artifacts, pinned Node/pnpm Render build, Docker context excludes local env/data. | Final audit, Docker image/context and hosted served bundle/header examination. |
| Browser cross-origin and injection | Exact HTTPS CORS, safe error boundary, CSP tied to actual API at build, frame/no-sniff/referrer headers; HSTS on production API. | Actual hosted CORS/TLS, CSP, routing and axe smoke. |

## Current defect and operational findings

- PostgreSQL migration startup previously lacked cross-process serialization and explicit database connection/pool bounds. Added session advisory locking and bounded runtime/migration settings. Real isolated concurrent Alembic and pool tests passed.
- Round 6 process-local cost limits and auth leases were reset by a new process. Added PostgreSQL-backed admission, pre-dispatch project/manager quota, expiring claims, operational switch and additive migration. Real PostgreSQL controlled tests passed. Further cross-process and hosted checks are tracked in the matrix.
- Production frontend hosting targeted Netlify. Moved deployment definition and docs to Render Static Site and the exact-origin build. Official schema and synthetic-origin bundle validation passed. Hosted delivery remains unverified.
- First idempotent creation against PostgreSQL returned 404 because ORM INSERT row count was unreliable. Fixed claim to use INSERT RETURNING. Independent concurrent identical event/incident create and SQLite parity passed. Stable ordering for tied activity times fixed restored app snapshot parity.
- Authenticated Neon CLI 9.19.3 and official plugin installation verified. Created a single Free project shy-mode-67514239, AWS Frankfurt, PostgreSQL 16, fixed 0.25 CU; default scale-to-zero after five minutes and six-hour history. The managed database is empty of user records and the durable AI control is disabled. Client TLS verified via libpq; pg_stat_ssl reflects the upstream proxy connection.
- Render CLI authenticated; actual Hobby workspace has no payment card, zero pipeline spend limit; five unrelated services untouched. Google AI Studio confirmed existing Free key/project and Flash Lite 15 RPM, 250K TPM, 500 RPD. Existing project key matches masked dashboard suffix. Secure Render secret-file runtime support, non-root group permissions and exclusion from build context added; private values remain in ignored local storage. No upload yet.

## Cost and deployment state

One dedicated Neon Free project; no Render MissionFlow resources yet. Actual/reserved Gemini attempts 0/0 of maximum 24; provider project Free and model limits verified. Render builds/deploys 0/0. No release branch pushed, no ordinary SQLite database or real user records imported. Docker engine unavailable locally; actual Render Docker build remains mandatory. No Round 8.

Render publication is blocked by specification section 3.3 until the owner explicitly confirms pushing and deploying from `codex/qa-round-7`. The five existing unrelated services are preserved. No plan changes, payment method changes, paid services or paid trial. The project has no commercial SLA.

## Current checkpoint

Refer to the [latest matrix](qa-round-7-verification.md) and [resume file](qa-round-7-resume.md) for exact acceptance counts and next executable actions. The release remains INCOMPLETE pending the actual hosted Render services, security/authorization and browser journeys, live Gemini workflows, hosted restart/persistence and remaining operational gates. The production database is prepared for the next authorized phase.

Current acceptance count: 37 PASS, 12 IN_PROGRESS, 4 BLOCKED, 24 NOT_RUN (77 total). Final affected local browser checks: manual journey 1 PASS, existing controlled fixtures 3 PASS. Original Round 7 seven-case HTML report remains intact. An initial Playwright run's default output cleanup removed older ignored JSON reports; extracted 59 original retained HTML summaries to an ignored evidence index. Prior committed QA reports and original HTML evidence remain available; missing raw JSON is an evidence limitation. All later runs use an independent output directory.
