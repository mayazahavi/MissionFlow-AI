# MissionFlow AI v4 — QA Round 7
## End-to-End Cloud Deployment, PostgreSQL Verification, Operational Readiness and Release Acceptance

**Specification:** 2026-12-18 / code-reviewed / owner deployment brief  
**Repository:** https://github.com/mayazahavi/MissionFlow-AI.git  
**Reviewed baseline:** `main`, `25e3a016badfc1d3901f19b261ad0eff29c91520` — Complete QA Round 6 system quality and security verification  
**Owner:** Maya Zahavi  
**Execution:** Codex, in the existing MissionFlow AI repository.  
**Target:** a real, publicly reachable academic-course release with the existing full functionality, using only verified free-tier resources, not a mock UI or a deployment tutorial.

---

## 1. Mission and mandatory outcome

Complete Round 7 from initial cloud-account/resource discovery through working deployment and verified operation. The owner has not yet provisioned any project cloud resources. Treat previous references to prepared services as plans/configuration, not evidence that services exist. Discover the actual state first. Reuse the correct resources if discovery proves they already exist; never create duplicates.

Deploy the application, not a substitute, and return its actual HTTPS user-facing URL. Establish a correctly migrated, persistent PostgreSQL database. Validate the deployed frontend, backend, database, deterministic solver and real Gemini workflows as a connected system. Repair proven defects and add regression tests.

Do not merely generate a checklist, write configuration files, run local tests, or report that the application is ready to be deployed. Provision and deploy when authenticated access, owner authorization and verified no-cost operation permit it. If blocked, complete independent work, record the blocker and precise next action, and resume after the owner resolves it. Never mark a cloud requirement PASS using local-only evidence.

### 1.1 Fixed architectural decisions

| Layer | Required implementation |
|---|---|
| Repository | Existing single GitHub repository; retain `frontend/`, `backend/`, and infrastructure/docs |
| Frontend | Existing React + TypeScript + Vite; **Render Static Site**, not Netlify |
| Backend | Existing Python 3.12 + FastAPI + SQLAlchemy + Alembic; **Render Docker Web Service** |
| Database | **Neon managed PostgreSQL**, TLS; dedicated MissionFlow project/database; not Render Postgres, not SQLite in cloud |
| Optimization | Existing Google OR-Tools CP-SAT and independent constraint validator; never delegate final legality to an LLM |
| AI | Existing Gemini integration and six agent roles, using the verified free-tier project/model |
| Hosting model | Two distinct services in the same Render workspace; frontend CDN, API single free instance/single Uvicorn worker |
| Local development | Preserve Windows/SQLite workflow; use isolated PostgreSQL/Docker for database parity tests |
| Language | English product interface and default user-facing wording; Hebrew and English inputs and AI output in the language requested/selected by the user; retain correct RTL presentation of Hebrew output |

No Netlify dependency or account creation. Replace its active deployment instructions with Render Static Site instructions. Keep or remove legacy `netlify.toml` only as needed to make the supported target unambiguous; document the decision. Do not change the product architecture, redesign screens, introduce new agents, switch database vendors, add paid infrastructure, or begin Round 8. Do not replace existing authentication with Neon Auth. Use genuine product data models rather than hard-coded demo data.

### 1.2 System facts to preserve from the reviewed source

- `render.yaml` currently defines `missionflow-api` as a free Docker web service: root `backend`, Dockerfile `./Dockerfile`, readiness `/ready`, auto-deploy off, production environment, Gemini, secrets requiring injection.
- `netlify.toml` currently builds the frontend and supplies SPA rewrites/headers; port the relevant behavior to Render.
- `backend/Dockerfile` uses Python 3.12 slim and a non-root runtime user. `backend/start.sh` runs Alembic and starts Uvicorn with one worker on `${PORT:-8000}`.
- `backend/app/config.py` rejects SQLite, unsafe JWT secrets, debug/raw incident logs, mock/demo mode and non-exact HTTPS origins in production. Preserve these fail-closed rules.
- `backend/app/database.py` uses Psycopg for PostgreSQL, `pool_pre_ping`, request-scoped sessions and rollback on exception. It accepts common PostgreSQL URL prefixes; preserve TLS and validate actual pool bounds/reconnection.
- `frontend/package.json` pins pnpm 11.25.0, uses `tsc -b && vite build` and emits Vite `dist`; use Node 24 LTS or the compatible exact pinned build version discovered in source.
- `frontend/src/lib/api.ts` reads build-time `VITE_API_BASE_URL` with `/api/v1` fallback. Configure the actual Render API HTTPS URL; no credential belongs in a Vite environment variable or bundle.
- `infrastructure/docker-compose.yml` already provides PostgreSQL 16, backend and frontend containers for local development. Do not destroy its ordinary named volume.
- Existing model `gemini-3.5-flash-lite`, liveness `/health`, readiness `/ready`, versioned API, JWT session, explicit proposal approval and read-only simulation are the baseline. Verify actual model availability and provider entitlement before using it. Do not silently switch model or provider.

Re-read each file at the current HEAD before edits. If HEAD has advanced, reconcile changes with this specification and record the actual revision; do not overwrite newer owner work.

---

## 2. Round 6 handoff and release risk

Read the immutable Round 6 specification, `docs/qa-round-6.md`, `qa-round-6-verification.md`, `qa-round-6-progress.md`, `qa-round-6-evidence.md`, `qa-round-6-results.json`, `qa-round-6-api-inventory.md`, `qa-round-6-resume.md`, `docs/requirements-traceability.md`, `tests/test-run-ledger.md`, `README.md` and `docs/deployment.md`.

Reported evidence at the reviewed baseline:

- 100/100 scoped local acceptance rows; 456 deterministic backend passes, six explicit live opt-in skips, nine frontend unit passes, app/E2E TypeScript and production build pass. Backend line/branch coverage: 90.70% / 79.04% (4,615/5,088 and 1,301/1,646). Entire frontend coverage was not measured.
- Prior controlled browser regression: 31 distinct Round 3, 71 Round 4, 51 Round 5 and 13 shared tests. Round 6 browser evidence includes 24 distinct controlled Chromium cases, targeted Firefox/WebKit, native Chrome/Edge, responsive and NVDA checks. Windows WebKit full landing-link traversal remained an environment limitation; do not claim formal WCAG conformance.
- Four live Gemini workflows passed on isolated data: Creator, Planner, Incident Resolver, Scenario Simulator. The Round 6 owner-authorized cap was 38 cumulative reservations, 8 attempted calls/rolling minute, with 15 actual attempts and 34 conservatively charged slots. That is historical evidence, not an allowance for Round 7.
- 17 product defects were corrected; retain their regressions, particularly stale AI results, cross-event ownership, atomic rollback, CORS errors, absolute arrival times, capacity/availability and independent approval validation.
- Local warm p95 portfolio 26 ms, snapshot 30.06 ms; versioned edit 44.74 ms; 20-client mixed p95 414.40 ms; validator 25 activities p95 20.93 ms warm / 65.81 ms cold. Separate network/hosted results from these local measurements.
- PostgreSQL concurrency/locking, Docker execution, cloud startup, backup/restore, TLS/CORS, real provider entitlement, persistent/multi-process admission/quota limits and hosted E2E are the mandatory Round 7 gaps.
- Source contains process-local authentication and AI admission/budget limits. One worker reduces concurrent-worker exposure but does not prevent restart resets or rollout overlap. Address persistent limits before enabling public AI.

Most raw historical XML, JSON reports, screenshot and execution artifacts are ignored under `backend/data/` and `frontend/test-results/`. Preserve the owner's existing local files and historical failures if present. Do not infer missing artifacts were executed solely from file names. Mark evidence as historical and distinguish raw verification from summary review. Retain sanitized Round 7 evidence independently; no credentials, real user data, or full test session tokens in source control.

---

## 3. Scope, safety and owner interaction

### 3.1 Authorization and no-cost policy (hard gate)

- The requested outcome authorizes preparing, configuring and deploying only the dedicated MissionFlow services at no additional charge once the owner has authenticated and confirmed the correct workspace/repository and no-cost provisioning. It does not authorize changing the owner's billing agreement, payment details, other services, or unrelated projects.
- Before any cloud write or deployment, verify the actual Render workspace plan, free service availability, current included compute/build/bandwidth usage and overage policy; Neon organization Free plan and quotas; Gemini project Free Tier, supported model and active limits (RPM/TPM/RPD or applicable dimensions). Read current official documentation. Capture redacted account-side status, not just pricing-page claims.
- A free instance type is not proof of zero charges: Render can charge for bandwidth/build overages when a payment method is attached; verify relevant account controls and remaining allowance. If no-cost operation cannot be verified or guaranteed for a proposed action, stop before the action; explain the concrete risk and ask the owner. Never add/remove a payment method, buy credits, enable billing, change plan, provision a paid resource or accept a paid trial with automatic conversion. Never disable existing spend controls.
- Use one free API instance, one static frontend, and one dedicated Neon free project; use a temporary isolated Neon branch/database only if allowed within verified free limits. No paid Redis, additional hosted workers, hosted production load generator, scheduled keep-alive, paid monitoring, domain purchase, or paid AI fallback. No unnecessary builds, resource recreation or high-volume remote testing.
- Keep account/project quotas and local engineering ceilings separate. Use the lower of measured current entitlement and our safety limits. If an upstream quota is reached, stop affected live calls, preserve checkpoints and complete deterministic work; do not open more projects/keys to bypass quota or exhaust the service intentionally.
- If the owner wants to pay later, require a separate explicit decision. An authorization to deploy free does not authorize any cost.

### 3.2 Access and secret handling

Prefer official Render and Neon CLI/API integrations or authenticated browser/dashboard tools that are actually available in the owner's Codex environment. Check versions and supported commands with official docs and `--help`. Prefer interactive owner authentication (`render login` / applicable Neon CLI login, if supported by installed versions). Owner completes sign-in, MFA, OAuth, GitHub App authorization, or any security challenge. Do not assume a signed-in browser grants terminal access.

Ask only for the minimum manual action when blocked, in the owner's language, with precise account page, desired action and verification afterward. Never ask for passwords, OTPs, credential screenshots or API keys pasted into chat. Store secrets directly in the provider's secret configuration or an ignored private local environment by approved secure means; use bounded, least-privilege tokens if necessary and revoke temporary deployment credentials when no longer needed. Do not render secret env values, raw connection strings, Authorization headers, passwords or tokens in commands, terminal output, logs, browser screenshots, public docs, generated frontend, Git history or evidence. Do not read unrelated credentials.

Required owner/account inputs only if unavailable:
1. Render and Neon accounts (sign-up/login by the owner if necessary).
2. Authorization linking the exact GitHub repo to Render, and confirmation of workspace/branch and free configuration.
3. Verified Gemini Free Tier key already used by the project; owner injects it securely if not accessible in the permitted environment.
4. Confirmation of any deployment requiring a Git push and any action where billing or data risk is unclear.

Create a random, unique strong JWT signing secret server-side (>=32 unpredictable characters, preferably 48 random bytes encoded safely); do not regenerate it on every restart. Separate local, staging/test and hosted secrets. Never copy the local SQLite database or real account records to the cloud without a separate owner-approved migration plan. The new public portfolio begins empty for each new account. Use synthetic events only for tests.

### 3.3 Git/deployment change discipline

Read repository instructions and status first. Keep unrelated work intact. Record HEAD, branch and diff. Work on a clearly named Round 7 branch if necessary. Preserve the Round 6 commit as rollback baseline. Make reviewable logical checkpoints/commits only of intended files. No force push, history rewriting, disabling branch protection, destructive migration, public credential exposure or pushing raw reports. To actually deploy, Render must build a reachable committed Git revision: ask owner once for the exact branch/push and publication if not already explicitly authorized; after approval, push only the reviewed release branch and trigger the intended deploy. Do not merge to main or change its protections without separate authorization; record whether the tested URL serves main or a release branch and pin the exact commit. Keep auto-deploy off during verification unless owner separately opts in.

---

## 4. Mandatory interruption and resume protocol

**Create these files before the first installation, test, cloud mutation or live call.** Update them continuously through Round 7; do not wait for the end.

| File | Purpose |
|---|---|
| `docs/qa-round-7-spec.md` | Immutable copy of this approved specification with SHA-256 |
| `docs/qa-round-7-progress.md` | Append-only timestamped checkpoint log |
| `docs/qa-round-7-results.json` | Machine-readable acceptance registry and budgets; atomic updates |
| `docs/qa-round-7-evidence.md` | Evidence index: actual commands, revisions, results and sanitized artifact paths |
| `docs/qa-round-7-resume.md` | Exact next action/command and pending prerequisites for another Codex session |
| `docs/qa-round-7-cloud-inventory.md` | Non-secret service/DB identifiers, workspace, region, URLs, plan, deploy IDs, Git SHA, health and status, settings names only |
| `docs/qa-round-7-verification.md` | One row for every mandatory subcase; expected/observed/status/evidence |
| `docs/qa-round-7.md` | Final QA and deployment report, defect register and final decision |

Persist state before and after each long command, every test batch, every defect/retest, every provisioning/deploy action, and at least every 10 minutes. Use dated append-only entries with current case, action, result, failure cause, files modified, build/deploy ID, revision, artifact paths, next exact command, estimated remaining budget and risks. Keep chronological failed attempts. Checkpoint even when provider or owner access is blocked. Record actual command without secret values. Store raw artifacts in ignored isolated directories, index redacted summaries in docs. Preserve sanitized evidence in versioned release checkpoints if appropriate; don't rely solely on terminal/chat history.

Minimum registry shape (expand with real details, no fabricated data):
```json
{
  "round": 7,
  "baseline_sha": "25e3a016badfc1d3901f19b261ad0eff29c91520",
  "phase": "A",
  "active_case": "R7-000",
  "last_checkpoint_utc": null,
  "cases": [],
  "defects": [],
  "resources": [],
  "operations": [],
  "live_gemini": {
    "authorized_cumulative_ceiling": 24,
    "actual_attempts": 0,
    "reserved_or_uncertain_slots": 0,
    "last_attempt_utc": null,
    "provider_limit_verified": false,
    "ledger_path": null
  },
  "build_deploy_budget": {"builds": 0, "deploys": 0, "remaining_verified_allowance": null},
  "next_action": null
}
```
Each case row: ID, phase, priority, requirement, status (NOT_RUN / IN_PROGRESS / PASS / FAIL / BLOCKED / conditional N/A), attempt history, timestamp, exact revision, environment, expected, observed, evidence, changed files, unresolved blocker, next action. JSON writes via temporary file + atomic replace; do not erase earlier reports. For cloud writes, record operation intent before dispatch, status afterward, and resource IDs if created. If a response was lost, discover actual cloud state before retrying; never assume failure or create a duplicate. Likewise check last deployed SHA and deployment state before making another build.

**Resume after any quota interruption or crash:** read all seven operational/report files plus this specification; verify Git status/HEAD, changed files, existing cloud resources, deploy status, DB revision and previous operation receipts. Confirm no stale process remains running. Reconcile emitted but unacknowledged cloud mutations, in-progress tests, and any reserved/uncertain Gemini calls (count conservatively without resetting). Resume at first unfinished mandatory case, or impacted failed case; reuse proven results at the relevant revision. Re-run only affected cases unless a shared code change demands wider regression. Never restart Round 7 from scratch. Never silently skip a failed case or reset billing/AI counters. Leave explicit manual handoff when owner input is required. Stop after report/owner review; do not start Round 8.

---

## 5. Execution phases and acceptance cases

Each lettered subcase below is mandatory unless a feature is genuinely inapplicable under the fixed architecture and the reason is proven. Register every subcase before execution. PASS requires observed assertions and a reproducible evidence link at the exact relevant revision. A local test, hosted test, configuration inspection and actual account observation are distinct evidence types. P0 = security, data integrity, cost or release blocker; P1 = required functional/operational acceptance.

### Phase A — Baseline, access, preflight and deployment plan

**R7-000 — Source and Round 6 preservation (P0/P1)**
- A: Verify Git baseline and all referenced Round 6 reports/registry. Inventory available raw evidence, existing scripts and current dependencies. Reconcile any mismatched/stale status without rewriting historical results.
- B: Run a small deterministic baseline (backend critical security/approval/simulation/constraint cases, frontend unit/typecheck/build, secret scan); run the complete final regression after changes. Disable real live provider tests unless explicitly selected.
- C: Document local setup, available Docker engine, CLI/network capability, credentials presence booleans, available RAM/disk, and blockers. Do not report unavailable tools as used.

**R7-001 — Account, entitlement and no-cost guard (P0)**
- A: Locate/authenticate correct Render workspace and authorized GitHub repo; locate actual Neon organization/project (none expected); inspect resource inventory. Record confirmed free plan, usage, quotas, overage safeguards and region availability. If account action required, hand off only that action.
- B: Verify Google AI Studio project/model free eligibility, active RPM/TPM/RPD (and other applicable limits) and remaining allowance; use owner-assisted dashboard if needed. Metadata/model lookup does not itself prove billing eligibility. Do not expose secrets or enable paid billing.
- C: Produce a zero-additional-cost plan with minimum resource count, actual intended services/region and bounded test/build/provider call budget. Ask owner for unresolved risk before provisioning. Use course-release language, not commercial SLA.

**R7-002 — Cloud config as code and security design (P0/P1)**
- A: Update `render.yaml` for free Docker API and Render Static Site. Validate actual Blueprint schema with official tooling or equivalent verified schema. Do not provision a Render database. Prefer explicit configuration and reviewed branch; don't use guessed resource IDs.
- B: Render frontend: root `frontend`, Node 24 + pnpm pinned to repo, frozen lockfile, production build, publish `dist`. Add SPA rewrite `/*` → `/index.html` with Rewrite action; preserve static asset delivery and correct 404 behavior for API paths. Include exact security headers; no secret in static build.
- C: Document deployment order resolving circular frontend/API URLs: reserve/identify actual static-site origin, configure API CORS precisely, then build frontend with verified API URL. Use gated initial rollout and bounded redeploys. Update `docs/deployment.md` and README to Render-only hosting; keep local setup unchanged.
- D: Threat model public signup, cross-account API, AI cost abuse, free-service cold starts, database writes, cloud rollout overlap, logs and supply chain. Explicitly list protected assets and cases that prove controls. Do not open broad CORS, disable validation, or add test-only runtime bypass.

### Phase B — Real PostgreSQL and Docker parity (before broad cloud publication)

**R7-003 — PostgreSQL engine and test isolation (P0)**
- A: Use disposable local PostgreSQL (prefer existing Compose or separate isolated project/ports/volume) with actual version compatible with Neon. Keep ordinary SQLite and existing volumes unchanged. If local Docker unavailable, use a verified free isolated Neon database/branch with owner approval and bounded usage; do not mislabel SQLite as PostgreSQL.
- B: Ensure test fixtures fail closed when DB identity is not explicitly test-only. Add a Postgres-specific test configuration/markers that runs against actual Psycopg connection and independent sessions. Do not silently reuse a production URL or truncate cloud live tables.
- C: Prove UTC/RFC3339, time-zone-aware persistence, local-time/UTC conversion incl. DST, numeric precision, uniqueness, foreign keys/check constraints, JSON serialization and nullable semantics using actual PostgreSQL; compare relevant SQLite behavior.

**R7-004 — Fresh/upgrade migrations, safe startup (P0)**
- A: Run actual Alembic upgrade fresh empty PostgreSQL DB to head; inspect revision/tables/indexes/constraints and validate startup readiness. Repeat upgrade idempotently.
- B: On isolated copy of supported prior schema, populate synthetic linked events/resources/activities/incidents/audit and apply migrations; assert exact preserved IDs, references, ownership, versions, scheduling rules and audit. Do not stamp unrelated schema or discard prior rows.
- C: Check migration safety if two startups overlap; serialize migrations or prove safe deployment policy preventing concurrent upgrades and identify exact lock/timeout behavior. Simulate failure locally: not-ready state, no serving inconsistent schema, recovery and rollback/restore procedure.
- D: If introducing migrations (e.g., durable admission ledger), document schema changes, backward compatibility, upgrade, rollback plan, and data preservation. Prefer forward-compatible safe revisions rather than destructive downgrades.

**R7-005 — Transaction and concurrency integrity (P0)**
- A: Execute current critical security, solver, transaction, narration, migration and reliability tests on PostgreSQL, adapting only fixture infrastructure when necessary. Independent read-only connections must verify committed state, not shared-session illusions.
- B: Use two independent sessions/transactions and controlled barriers for competing approvals, concurrent activity/resource edits, stale proposals, duplicate requests, restore and lifecycle operations. Exactly one valid version-changing commit for competing same-base writes; typed stale/conflict response; no partial write, duplicate audit, invalid schedule or cross-event reference.
- C: Inject commit failure/lock contention only on isolated DB. Prove rollback after flush across activity assignments/dependencies/outages/history and recovery with a fresh session. Revalidate committed plans independently against hard constraints C1–C5 and confirmed rules.
- D: Exercise concurrent late Gemini results with controlled transport (no external calls) and confirm draft/incident/planner/narration stale version rejection and simulation isolation using PostgreSQL.

**R7-006 — Connections, readiness and persistence (P0/P1)**
- A: Confirm bounded pool/overflow, connection and statement timeouts, pre-ping and safe reconnect. Test clean transaction release, connection loss, pool exhaustion, canceled request and subsequent recovery on disposable DB; record actual observed session counts and timeout behavior.
- B: `/health` reflects process liveness; `/ready` requires usable DB and exact Alembic head without sensitive details. Prove failure/recovery by controlled local tests, never intentionally disable cloud DB to test this.
- C: Test same isolated committed data across backend restart, including schedule version, assignments, confirmed outages/rules, History and non-persisted simulation. DB remains independent of container filesystem.

**R7-007 — Docker build and end-to-end runtime (P0/P1)**
- A: Build actual backend Docker image from source; production-like non-root process, correct PORT, healthy after Alembic. Check image/scoped dependency vulnerabilities and secret-bearing layers/build context; no `.env` or real DB included. Pin compatible dependencies; don't change versions gratuitously.
- B: Build frontend production assets with actual public API URL shape; test local Compose with isolated Postgres and frontend proxy/static serving where available. Verify core signup/manual plan/approval/read-only simulation with controlled test-only transport permitted solely in isolated test configuration.
- C: Record image/build logs, startup timing, architecture, dependencies, container health and safe cleanup. No Docker prune/down -v against owner environment, no keeping temporary containers unnecessarily running. If local Docker engine unavailable, report it honestly; obtain real backend image build evidence from Render plus independent local/isolated PostgreSQL tests, not a static-only Docker PASS.

### Phase C — Durable limits, security and free resource provisioning

**R7-008 — Shared and restart-safe AI budget (P0)**
- A: Inspect Round 6 process-local guards and execution telemetry. Implement a durable PostgreSQL-backed atomic quota/reservation mechanism (or equivalent proven existing durable solution) for project-wide request/time/token budgets, across all six roles and four workflows, across processes/restarts and rollout overlap. Retain safe local development compatibility. Use trusted server time; reserve before dispatch, account conservatively for retries, failed/uncertain attempts and input units. Enforce the lowest verified limit and a configured safety margin. Treat the Gemini project as also shared with other callers; do not claim the application ledger observes external clients.
- B: Implement/verify per-manager and global workflow admission, bounded lease recovery/expiry and release on timeout/cancellation. Ensure stale/crashed jobs cannot bypass limits; no duplicate provider dispatch for a lost acknowledgement. No extra external infrastructure. Retain one free API instance/one worker in deployment; demonstrate two-process correctness via local/isolated PostgreSQL, not paid scaling.
- C: Controlled concurrent boundary tests for RPM, TPM and daily caps, reservations, provider retry/backoff, restart, overlap and safe rejection with typed errors/Retry-After. No real provider quota exhaustion. Persist safe aggregate counters and record actual provider token counts only when supplied.
- D: Protect public signup/login/auth admission with bounded expensive work and a defensible shared/restart strategy. Test independent users, absent accounts, trusted proxy handling, multiple sessions, no attacker-controlled forwarded-header trust, no raw credential logs, no denial of unrelated manual writes. Keep public UI and normal manual features working even when AI is unavailable.
- E: Before enabling hosted real Gemini, prove durable global kill switch/administrative config and user-level limits that cannot be bypassed by registering extra accounts. Default public release quotas conservatively within the verified Free project; provide owner simple instructions to disable AI safely without deleting data. If project-wide budget cannot be bounded safely, keep hosted AI disabled, mark the AI release BLOCKED and ask owner.

**R7-009 — Security gates and deployment hygiene (P0)**
- A: Retain config guards (production PostgreSQL, strong unique JWT key, no demo/mock, safe logging and exact HTTPS origins). Verify production requests fail safely for missing provider/invalid settings; no accidental use of development fallback.
- B: Scan repository changes, tracked secrets patterns, frontend build/source maps and Docker context using sanitized secret scanner plus sentinel tests, not actual secret exposure. Verify backend-only Gemini/DB/JWT secrets; no raw prompt/token/credential leakage in logs or telemetry. Check known relevant dependencies/audits; risk-classify actual findings rather than declaring blanket certification.
- C: Verify user authorization on direct API routes, account ownership and no client-trusted identifiers; exact allowed methods/headers/origins, request size limits and safe error response. Frontend session lifecycle preserves account separation and logout behavior. No unreviewed changes to auth contract; test any intentional security changes.
- D: Review public API documentation exposure and diagnostic endpoints; limit sensitive operational details in production. Verify headers proportionate to deployment: HTTPS, HSTS where safely supported, no MIME sniffing, frame restriction, Referrer-Policy, CSP appropriate to built assets and exact API connect-src. Test no blocked legitimate navigation/API/AI requests. CORS must also wrap error responses; do not use wildcard origins.

**R7-010 — Provision dedicated Neon PostgreSQL (P0/P1)**
- A: Authenticate owner-confirmed Neon organization, verify Free quotas and choose a region close to Render API (record actual availability and rationale). Create/reuse **one** dedicated MissionFlow project, database and role(s), record non-secret identity; separate hosted data from test data. Do not provision duplicate resources after a timeout.
- B: Establish TLS-required connection using Neon-generated URI securely; use direct connection for migrations, select direct or pooled runtime with verified current compatibility. Configure least-privilege effective role for application and migration responsibility; if using same scoped role because current startup performs migrations, document tradeoff and avoid unrelated access. Never expose URI/password.
- C: Verify full isolated migration/locking parity, create clean hosted schema once, confirm exact revision and empty logical application data; validate owner isolation/DB quotas. Avoid importing local user/test/demo records. Retain synthetic data until evidence captured, clean up only synthetic owned records deliberately if permitted.
- D: Perform no-cost backup/restore drill on disposable data: use supported manual snapshot or encrypted/local private pg_dump plus restore to isolated database/branch; verify schema, representative exact rows, relation integrity, audit and application readback. Record duration and recovery limits; no destructive restore to hosted live database, no paid restore features. Remove temporary test resources only with confirmed identity/owner authorization; preserve required evidence.

**R7-011 — Provision and launch Render API (P0/P1)**
- A: Create/reuse exact `missionflow-api` free Docker Web Service in authorized Render workspace, region near Neon, correct branch/source revision, root `backend`, Dockerfile path and /ready health check. Verify plan before and after. Do not provision paid instances or resize without approval.
- B: Set secrets/config with official secure mechanism: `ENVIRONMENT=production`, `DATABASE_URL`, stable `JWT_SECRET`, exact `CORS_ORIGINS`, `AI_PROVIDER=gemini`, existing verified model, `ENABLE_DEMO_SEED=false`, safe logs, bounded verified AI limits and timeouts. `GEMINI_API_KEY` only after AI spend guard passes; no raw secret in docs. Configure additional migration/runtime variables only if implemented/documented.
- C: Trigger bounded deploy from approved committed revision. Inspect actual build logs, Docker runtime, migrations, worker count, health checks and HTTPS public origin. Diagnose memory/CPU/timeout failures on free instance without silently upgrading or degrading constraints. Actual /health and /ready must return successful safe responses; record URL and deployment ID. Check for pre-existing ongoing deploy before retry.
- D: Verify DB SSL-required connection from app environment, correct database/revision, no fallback to SQLite, fresh account empty data. Capture actual safe runtime/connection evidence. Cloud provider limitations blocking a requirement are BLOCKED rather than fabricated success.

**R7-012 — Deploy frontend on Render Static Site (P0/P1)**
- A: Create/reuse `missionflow-web` (or owner-confirmed unique name) in the same Render workspace, same repository/release revision, correct build/publish settings. Build from frozen lock using verified available Node/pnpm invocation; configure public `VITE_API_BASE_URL=https://<actual-api-host>/api/v1`. Never inject provider/DB/JWT credentials.
- B: Configure exact SPA rewrite and headers, HTTPS redirect and exact API CORS origin matching actual static URL without trailing slash. Verify deep-link refresh and asset MIME types; unlisted origins must not receive CORS permission. If URL changes, update both sides explicitly and retest.
- C: Build and deploy the actual production bundle; verify final served assets correspond to approved revision, no localhost or Netlify production dependency, no secrets, no mock data or API bypass. Observe deployed UI with actual browser; capture URL, deploy ID, revision and build evidence. Return only actual service URLs; never invent a URL.

### Phase D — Deployed acceptance and operational validation

Use the publicly deployed static frontend and Docker API and actual Neon DB. For hosted tests use synthetic accounts/events and uniquely tagged fixtures; no production-user probing, destructive actions, mass traffic or external fault injection. Execute deterministic and fault-injection tests locally/isolated; hosted tests must reflect real provider/DB paths, not mocked API responses. Preserve test artifacts without secrets.

**R7-013 — HTTPS, frontend routing and authorization on actual host (P0/P1)**
- A: Browser landing/sign-up/sign-in/sign-out, direct protected deep-link (fresh session/reload), empty portfolio, responsive desktop/mobile navigation and public pages. No broken assets, console errors, browser mixed content or accidental network calls to local API. Recent production build identity verified.
- B: Verify HTTPS and HTTP redirect, applicable security headers/valid TLS, exact allowed origin CORS preflight for Authorization/If-Match/Content-Type, disallowed origin, exposed Retry-After/request correlation as needed and readable safe API errors. Test against own URL only, no high-volume security scanning.
- C: Use two synthetic manager accounts; own vs foreign event/read/write/AI flow, rejected unauthenticated/expired/malformed token; verify denied operations do not change either snapshot/audit. Existing roles and inactive tests may be exercised in isolated PostgreSQL if hosted account role setup would require a dangerous admin path; record coverage scope explicitly.

**R7-014 — Manual end-to-end hosted journey (P0/P1)**
- A: Register new account; create synthetic multi-activity event manually, confirm time zone/local dates, rooms/staff/equipment, capacities/availability and activity requirements. Verify durable persisted values after reload/re-login.
- B: Assign/edit schedule where allowed, inspect locks/conflicts/requirements, validate using independent solver/validator, activate; verify explicit action, version and audit exactly. Try safe invalid placement and foreign resource; ensure rejection and unchanged committed plan.
- C: Update approved ordinary settings, view Overview and Resources/History, complete/archive/reopen only permitted lifecycle states, verify search and filters. Empty/loading/error states and retry remain present. Data returned by real API, not fabricated visual counters.

**R7-015 — Bounded live Gemini on the hosted system (P0/P1)**
- A (W1 Creator): Real configured model with complex but bounded English/Hebrew synthetic event brief, missing-detail clarification if applicable; preserve exact event times, activities, roles, rooms, equipment and availability. Review and explicitly save. Verify no invented requirements, correct DB facts and language behavior.
- B (W2 Planner): On synthetic unscheduled fixture with explicit local slots, hard rooms, existing AV/staff/equipment requirements, gaps/dependencies and lock, compute actual CP-SAT plan; independently validate all placements and resource needs, preview does not mutate, explicit apply changes one version/audit. English response when requested.
- C (W3 Incident): Synthetic confirmed delay/absolute earliest local start (e.g., 11:30), preserve duration/gap and resources; reviewed interpretation, up to three distinct feasible options where possible, impact computed, Hebrew response when requested. Explicit valid approval only, confirmed rule/outage/version/history persisted; stale/repeated proposal rejected.
- D (W4 Simulator): Synthetic time-bounded equipment/room capacity reduction and restoration (e.g., 2→1→2), reviewed hypothesis, grounded ranked alternatives, explanation in requested language; exact active snapshot, version, outages and History unchanged both after result and reload. No apply route.
- E: Verify genuine provider/model metadata linked to safe host request ID/role/attempt ledger, controlled no-fallback tests, correct language, real server-side provider calls. All six existing AI roles remain active according to existing design; do not claim broad live role coverage without actual evidence. If no key/network/quota or provider returns transient failure, record BLOCKED/FAIL truthfully and continue other cases.

**Live safety budget:** Round 7 proposed ceiling **24 cumulative actual/reserved/uncertain attempts, at most 8 attempted calls per rolling 60 seconds and 12 per paced batch**, subject to lower verified provider/owner/current-day allowance, account activity and runtime safeguards. This is a maximum, not a target. Reserve before any external attempt; include retries, failures and all calls across local/hosted processes during Round 7; persist across interruption. Run workflows one at a time and wait at least 65 seconds between batches when needed; respect longer Retry-After. Use minimal bounded synthetic prompts and avoid repeating proven cases. Read ledger before each batch; stop at the lower limit, request explicit owner approval if genuinely necessary to raise the local ceiling and only within verified free quota. Never induce real exhaustion, conduct live AI load tests or use paid fallback. Record provider model, role, time, duration, status, correlation, actual token counts only if provided, charged reservations vs actual dispatch; no raw prompts or keys. Round 6 historical attempts are not a new Round 7 grant.

**R7-016 — Real data persistence and controlled restart (P0/P1)**
- A: Capture exact synthetic event snapshot/version/rules/assignments/incident/history after approved changes. Sign out, restart or redeploy the single dedicated API service once (if within budget and owner-approved operational window), sign in again and independently read DB/API/History. Assert exact retained records; ephemeral simulation never becomes an applied event change. Verify ready returns and durable AI counters remain enforceable.
- B: Observe natural free-tier sleep/wake when practical; do not send periodic keep-alive pings or intentionally burn quotas. Test initial frontend recovery with bounded requests and clear pending/retry states; no duplicate mutations or silent lost session. Treat unobserved cold-start as NOT_RUN/BLOCKED rather than claiming pass.
- C: Validate backup artifacts/recovery instructions from R7-010, rollback route to last known viable application revision and a migration-aware restoration plan. Do not execute destructive rollback on live data. Record actual rollback drill on isolated copy.

**R7-017 — Performance and free-tier operating envelope (P1; P0 for integrity/cost)**
- A: Reproduce local 25-activity validator PRD PERF-01 p95 <=1s using a documented fixture, real solver and PostgreSQL where applicable; compare Round 6 baseline. Do not redefine the PRD or count infeasible/search-limit as successful scheduling. Report server-side and E2E/network metrics separately.
- B: Hosted warm sample: 10–20 sequential lightweight owned portfolio/snapshot/validator reads or bounded valid operations, at most 1–2 concurrent clients only if allowance permits, no AI during sampling. Include p50/p95/max and sample count, unexpected failures, memory/CPU where platform exposes them, DB pool/latency and correctness. Use proposed warm engineering goals p95 <=2s for representative normal read/validation and edit <=3s end-to-end; contrast with PRD server metric. Report misses with root cause and retest; do not publish falsely passing data. Do not confuse cold starts with steady latency.
- C: Record separate naturally cold startup timing from request to readiness to successful normal task; initial cold response/retry clarity, eventual recovery. Proposed academic operating goal: recover within 120s where provider/network allows; if not, mark result and assess against actual provider behavior, no unconditional uptime promise. Record whether browser or API timeout required manual retry.
- D: Assess free instance RAM/CPU against OR-Tools and normal event sizes using bounded local performance tests; verify actual hosted service doesn't crash or produce illegal partial plans. Report provider resource caps/remaining quotas, bandwidth/build usage, Neon scale-to-zero and storage, API budget and number of live calls/builds. No large stress/soak on public free service. Known resource limits are reported; mandatory correctness or safety failures block closure.

**R7-018 — Hosted usability and accessibility smoke (P1)**
- A: Representative production desktop, mobile (at least 390px) and keyboard path in Chromium; test Firefox/WebKit or actual supported Safari when available for representative hosted pages without repeating all Round 6 permutations. Verify focus, labels, visible content, navigation/refresh, errors and requested Hebrew/English output. Run scoped axe checks; preserve Round 6 fixes. No claim of complete accessibility certification.
- B: Verify single-account session invalidation, AI progress/error/retry status and schedule-first usable layout in existing design. Do not redesign screen visuals, add invented dashboard metrics, or change workflows for cosmetic reasons. Record Windows WebKit full-tab limitation; if native Safari unavailable document exact boundary and remaining check.

**R7-019 — Operational diagnosis and failure runbook (P0/P1)**
- A: Actual provider logs/Render status and Neon connection metrics (only safe data), request correlation across browser/API/AI trace and audit, readiness and useful typed errors. Confirm log verbosity and retention limits; no private user text, token, secret or model chain-of-thought.
- B: Document exact safe steps to diagnose cold start, failed build, migration error, DB connection/quota/restore, provider quota/timeout, stale conflicts, CORS/configuration and secret rotation. Demonstrate relevant fault paths locally/isolated, then benign hosted verification; no deliberately disrupting external service.
- C: Write owner-friendly start/promote/rollback/disable-AI and cost-control runbook with exact dashboard paths, current URLs, release branch/commit, settings names (no values for secrets), how to monitor free allowances and when to stop. Document no commercial SLA and expected free-tier cold-start behavior.

### Phase E — Final regression, evidence and release decision

**R7-020 — Final code and regression (P0/P1)**
- A: Run complete current deterministic backend pytest suite against isolated SQLite (previous 456+6 explicit live skips is historical), and required PostgreSQL-specific integration/transaction suite on real PostgreSQL. Record actual counts, skips and scope; no hidden failures, disabled tests, mock production bypass or false pass. Add regression coverage per newly repaired defect.
- B: Frontend nine historical unit cases plus new unit tests, both app/E2E TypeScript checks, frozen dependency build, severe/static checks, relevant audit and secret scan. Re-run impacted browser suites for changed areas (R3–R6 contracts, shared auth/cache/CORS/draft/planner/incident/simulation). Re-run broad regression if shared change warrants. Deduplicate test counts; preserve prior failures and final rechecks. Avoid unnecessary live Gemini reruns.
- C: Verify final deployed revision matches code tested. If fix after hosted smoke, redeploy bounded approved revision and rerun affected hosted gates; recheck health, TLS, actual DB, secrets, CORS, critical journey and cost budget. If deploy failed, give truthful rollback/blocked status; never mix evidence across revisions without impact assessment.

**R7-021 — Traceability, risk and mandatory closure (P0/P1)**
- A: Complete every lettered subcase in `qa-round-7-verification.md` with actual observation and evidence. Map FR-01–22, NFR-01–10 and specialized quality/acceptance requirements to prior and new evidence in `docs/requirements-traceability.md` and `tests/test-run-ledger.md`. Mark historical, locally verified and hosted verified separately.
- B: Maintain defect register (R7-BUG-xxx: severity, actual reproduction, root cause, fix/source, before/after tests, affected regression, remaining risk); distinguish infrastructure blockers, provider restrictions and harness errors. Report all failing/blocked cases with actionable next step. Include actual no-cost configuration, usage observed, known overage limitations, provider free entitlement, account-specific limitations, data recovery evidence and bounded performance measurements.
- C: A **PASS / Round 7 complete** decision requires actual HTTPS frontend and backend on Render, persistent Neon PostgreSQL with migrated correct schema, successful Docker/cloud runtime, current-code complete deterministic regressions, real hosted manual journey plus four hosted Gemini workflows, no unauthorized access or illegal/partial schedule or simulation mutation, verified durable limits, restart persistence, no leaked credentials, tested isolated backup/restore, actual billing/free-tier verification and all mandatory subcases PASS or genuinely justified conditional N/A. Mandatory NOT_RUN, BLOCKED or FAIL remains an open gate; do not mark complete merely because a URL loads. No unresolved P0 or mandatory P1. If a required account action has not happened, final status is INCOMPLETE/BLOCKED with next step, not a fake completion.
- D: Save final checkpoint, deployment/revision IDs, exact next action, verified URLs and sanitized reports. Stop after Round 7; await owner review. Do not start visual redesign/Round 8 or final submission/Round 9 automatically.

---

## 6. Commands, evidence and operational conventions

Use actual installed commands and repository paths after inspection. Examples are starting points, not claims of successful execution. Run local commands in the existing Windows environment with two terminals as needed.

```powershell
git status --short
git rev-parse HEAD
git remote -v
# In backend (isolated test environment; verify DATABASE_URL target first)
$env:MISSIONFLOW_LIVE_GEMINI = "0"
.venv\Scripts\python.exe -m alembic heads
.venv\Scripts\python.exe -m pytest -q --junitxml data/round7-backend.xml
# In frontend
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm build
# Inspect existing Compose configuration; use a distinct project/isolated volume
# and explicit test environment before starting it. Do not use down -v on ordinary data.
docker compose -f infrastructure/docker-compose.yml config --services
# From repository root
.\tests\secret-scan.ps1
```

Use verified official CLI commands, not guessed API requests. Validate `render.yaml`; actual cloud login and provision may require owner interaction. Never print all environment variables or unfiltered provider configuration. Check masked status from services and provider dashboard, not secret contents. Use actual hosted origins when running safe GET/OPTIONS checks, never placeholder results. For DB evidence, capture Alembic revision/dialect/SSL status and aggregate counts without DSN or private rows. For each cloud mutation record plan, service/project ID, deployment ID, branch/commit, status and time. Raw reports may be sensitive; keep them local/ignored and publish only sanitized excerpts or aggregate results.

Audit official links as needed during execution; provider terms and free limits change:
- Render static sites: https://render.com/docs/static-sites
- Render Blueprint schema: https://render.com/docs/blueprint-spec
- Render CLI/API: https://render.com/docs/cli and https://render.com/docs/api
- Render free service limits, inactivity, storage and overage: https://render.com/docs/free
- Render SPA routing/headers: https://render.com/docs/deploy-create-react-app and https://render.com/docs/static-sites
- Neon CLI: https://neon.com/docs/cli
- Neon plan limits and recovery: https://neon.com/docs/introduction/plans
- Neon connections: https://neon.com/docs/connect/connect-from-any-app
- Gemini billing and provider limits: https://ai.google.dev/gemini-api/docs/billing and https://ai.google.dev/gemini-api/docs/rate-limits

## 7. Final delivery to the owner (report content)

Return a concise Hebrew executive summary if the owner writes in Hebrew; keep technical artifacts and code/documentation professionally written in English. Provide the following only when verified:

1. Actual clickable frontend HTTPS URL for the owner/lecturer, actual API HTTPS base URL and /health and /ready; no invented links.
2. Release branch, deployed Git SHA, both Render deployment IDs, non-secret Neon project/region and DB schema revision; whether the owner needs further approval/merge.
3. Status of each acceptance case, exact counts and evidence paths, product defects fixed, remaining limitations, and total cloud build/deploy actions.
4. Evidence that all four hosted real AI workflows and existing manual workflow work; AI quota/billing status, actual/reserved Gemini attempts, effective limits and cost controls.
5. Actual observed free-plan use for all services, cold/warm performance and reliability, backup/restore result, security and accessibility scope; explain any real remaining risk. Free educational deployment is not a guarantee of commercial production availability or certification.
6. Commands/instructions for local run and cloud management, rollback, cost prevention and credential rotation without secret values.
7. Explicit final verdict: PASS — deployed and verified, or BLOCKED/INCOMPLETE — remaining mandatory cases. Include exact checkpoint/resume instruction, no next-round execution.

## 8. Prompt to resume after the user's Codex quota resets

> Resume MissionFlow AI QA Round 7 from the latest persisted checkpoint, not from the beginning. Read docs/qa-round-7-spec.md, docs/qa-round-7-resume.md, docs/qa-round-7-progress.md, docs/qa-round-7-results.json, docs/qa-round-7-cloud-inventory.md, docs/qa-round-7-verification.md and docs/qa-round-7-evidence.md. Reconcile Git HEAD/diff, actual existing Render/Neon resources, deployed commit/operation state, database revision and cumulative AI/build budgets. Continue at the first unfinished mandatory subcase or impacted failure. Do not recreate existing resources, reset counters, repeat successful live calls unnecessarily, expose secrets, enable billing or begin Round 8. Preserve all previous outcomes and update checkpoint files before and after every important action.

