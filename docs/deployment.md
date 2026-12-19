# Deploying MissionFlow AI

The supported course-release architecture is a Render Static Site for React, a single Render Free Docker Web Service for FastAPI, and a dedicated Neon Free PostgreSQL project. The root render.yaml contains both services. Local Windows/SQLite and the existing PostgreSQL Docker Compose workflow remain supported. The legacy Netlify configuration has been removed.

No existing cloud service, plan or public URL is assumed. Read the [Round 7 cloud inventory](qa-round-7-cloud-inventory.md) for confirmed account-side evidence when available. Free hosting can sleep, pause or suspend. The academic release has no commercial availability commitment.

## 1. Verify the account and spending constraints

Before creating resources, sign into the owner-approved Render workspace, Neon organization and Google AI Studio project. Confirm the GitHub repository, reviewed release branch, free instance availability, remaining monthly bandwidth/build minutes, compute, storage, database branches and active Gemini model limits. In Render, inspect Workspace > Billing (monthly included usage) and Workspace > Settings (pipeline spend limit). A workspace with a payment method may incur outbound bandwidth or pipeline overage. If additional charges cannot be ruled out, suspend provisioning pending the owner's decision. Do not change payment methods or plans.

Use one free API instance, one static site and one dedicated Neon project. Prefer nearby API and database regions after checking actual available regions. During initial QA, use explicit deploys and keep preview environments off. For the approved ongoing course release, both services deploy automatically on commits to their linked release branch, subject to the Free build allowance and the workspace's zero pipeline spend limit. Record deploy SHAs, service identifiers and deploy IDs. No keep-alive traffic.

Official references: [Render free services](https://render.com/docs/free), [Render Blueprint](https://render.com/docs/blueprint-spec), [Render static sites](https://render.com/docs/static-sites), [Neon plans](https://neon.com/docs/introduction/plans), [Gemini billing](https://ai.google.dev/gemini-api/docs/billing), [Gemini limits](https://ai.google.dev/gemini-api/docs/rate-limits).

## 2. Database and migration

Create or reuse the dedicated Neon project only after the account gate passes. Select a direct connection string for the application and migrations. Keep the supplied TLS parameters and URL-encoded credentials. The application accepts the PostgreSQL Psycopg URL and standard PostgreSQL prefixes; production requires TLS. The application role must be limited to the dedicated database/schema. Startup currently uses that same scoped role to migrate, so it retains DDL access. No local SQLite or user records are imported.

Render's start script runs Alembic before launching Uvicorn. PostgreSQL migrations hold a session advisory lock, including during enum autocommit operations; lock and statement timeouts fail the deployment rather than serving an incomplete schema. Runtime pool limits are five retained connections, two overflow, five-second checkout, eight-second connection timeout, 30-second statement and 10-second lock timeout, pre-ping and five-minute recycling. Verify Neon SSL and actual revision in the deployment environment.

The v4_operational_admission migration adds operational_attempts, operational_leases and ai_control, initializes the durable global AI gate disabled, and leaves all event records unchanged. Previous editions can read the existing domain schema; never downgrade the ledger to reset usage. Use a tested isolated backup/restore or forward-compatible application revision. Take a private database backup before risky migrations; restore to an isolated database first and verify exact rows, relationships, versions and audit. Never run a destructive restore against the hosted live database.

## 3. Create and configure the API

Connect the exact approved repository and release branch in Render. Select Docker Web Service, Free compute, root backend, Dockerfile ./Dockerfile, readiness /ready and one instance. The ongoing course release uses automatic deploys on commit, with preview environments off. If using the Blueprint, review both service settings before applying it. The API reads PORT, uses one Uvicorn worker and runs without trusting forwarded client headers. Authentication admissions count the actual socket peer; clients sharing a reverse proxy share its host bucket, with separate account and global bounds.

| Environment variable | Configuration |
| --- | --- |
| ENVIRONMENT | production |
| DATABASE_URL | Dedicated Neon direct TLS URI, secret |
| JWT_SECRET | Stable unique random 48-byte encoded signing secret, kept server-side |
| CORS_ORIGINS | Exact actual static HTTPS origin, no trailing slash. If the origin has yet to be allocated, use an empty allowlist during initial backend verification. |
| AI_PROVIDER | gemini |
| GEMINI_MODEL | gemini-3.5-flash-lite, subject to account-verified free eligibility |
| ENABLE_DEMO_SEED | false |
| AI_ENABLED | false during provisioning and until durable budget, provider entitlement and approval are verified |
| GEMINI_API_KEY | Inject securely only after the AI release gate passes |
| AI_REQUESTS_PER_MINUTE, AI_INPUT_TOKENS_PER_MINUTE, AI_REQUESTS_PER_DAY | Course release: 8, 125000, 450 respectively; 50 daily attempts of headroom for other project callers |
| AI_REQUESTS_PER_MANAGER_PER_DAY | Course release: 400 per manager, further bounded by the persisted 450-attempt project quota |
| AI_MAX_CONCURRENT_WORKFLOWS | Prefer two for the course instance; verify actual resource envelope |
| LOG_RAW_INCIDENT_TEXT, LOG_LEVEL | false, INFO |

Generate and store secrets privately in the provider's secret settings; keep the signing secret stable across restarts. The Render CLI can supply them as a private `missionflow.env` secret file mounted at `/etc/secrets/missionflow.env` at runtime. The Docker image runs as a non-root user in group 1000 to read the mount and excludes the file from the build context. Explicit environment variables take precedence over dotenv settings. Avoid echoing values into a terminal, chat, build arguments, screenshots, Git or frontend environment. Production disables interactive API docs and OpenAPI exposure. /health is liveness and /ready verifies the usable database and exact Alembic head.

## 4. Create and configure the static site

Resolve the two URLs explicitly: discover/reserve the actual static-site origin if Render permits it before building, configure API CORS to that exact origin, deploy API and verify /health and /ready. If the static origin only becomes available after creation, start API with an empty CORS allowlist, verify its exact public URL, create the single static site with that API origin, then set API CORS and perform one bounded API redeploy. Do not guess service URLs or add wildcard origins. Confirm both actual origins and commit IDs in the cloud inventory.

Render Static Site settings are root frontend, Node 24.24.0, pnpm 11.25.0, build command **npx --yes pnpm@11.25.0 install --frozen-lockfile && npx --yes pnpm@11.25.0 run build:render**, publish dist, and VITE_API_BASE_URL set to the actual HTTPS API origin with /api/v1. This public value only contains the API origin/path. The Render-specific build rejects missing, insecure, local or unexpected API URLs and emits an exact-origin connect-src CSP. The Blueprint adds SPA /* rewrite, no-sniff, frame restrictions and referrer headers. Existing font resources are allowed by the build CSP. Render redirects HTTP to HTTPS. The standalone local frontend container retains its same-origin /api/ proxy.

Verify exact CORS using the actually allocated static-site origin, plus a disallowed origin. Static SPA routes refresh to the application, while API requests always target the different verified API host and receive its typed 404 responses for nonexistent routes. Confirm static asset MIME types, CSP and absence of mixed content, local API calls and secrets in the actual hosted bundle.

## 5. Enable or disable AI safely

Round 7 uses the lower verified owner/project quota and the application release budget, with reservations counted before any provider dispatch. The PostgreSQL ledger serializes attempts across processes, counts input estimates conservatively, tracks daily windows using Pacific time and independently caps manager usage. Each workflow has a bounded lease and reclaims expired crashed leases; no paid fallback. The provider's own project budget still includes other external callers. Do not set AI_ENABLED=true before verified free entitlement and quota configuration.

The global database switch remains disabled after the migration. From an authorized private server-side CLI environment configured with the **dedicated hosted database**, ENVIRONMENT=production and the approved production settings, use:

    python -m app.scripts.set_ai_enabled disable

Only after cost and release gates pass:

    python -m app.scripts.set_ai_enabled enable

The CLI stores the switch in PostgreSQL, which takes effect across processes and restarts. Both the environment opt-in and the durable switch must allow AI. Disable the durable switch first if usage or eligibility is uncertain, and set AI_ENABLED=false in the Render environment for subsequent deploys. Already dispatched calls may finish and remain charged. Manual event operations remain available. Use the dashboard to monitor provider project limits; never deliberately exhaust real quota. AI reservations and request/role/model telemetry do not store provider keys or raw prompts.

## 6. Verification and operations

After deployment, use actual service URLs from the inventory to verify TLS, /health, /ready, CORS and deep-link refresh. Register synthetic accounts only; verify an empty portfolio, manual event creation and durable resource assignments, hard scheduling constraints, explicit approval and history. Confirm account isolation, read-only simulations and version conflicts. Run the four real Gemini workflows paced within the verified remaining allowance. Re-read data and durable quota state after a bounded approved restart. Preserve sanitized execution evidence and the exact deployed commit.

For local developer operation, keep the README workflow and existing isolated Compose configuration. The tracked Round 7 verification specification and checkpoint files document current test results and release blockers. Follow the current cloud inventory and account-specific settings rather than hypothetical service names. Do not begin another deployment cycle until the owner reviews the available budget and the active deploy state.

## 7. Actual course release and operational runbook

Round 7 was verified on `codex/qa-round-7` and the owner subsequently approved promotion of that complete history to `main` for course submission. The public [MissionFlow workspace](https://missionflow-web.onrender.com) uses the [FastAPI service](https://missionflow-api-yq52.onrender.com) and dedicated Neon project `MissionFlow-AI` in AWS Frankfurt. The exact deployed revisions and deployment IDs are tracked in [the cloud inventory](qa-round-7-cloud-inventory.md). Production user accounts start with an empty portfolio; local data was not imported.

The two Render Dashboard services are `missionflow-web` (Static Site) and `missionflow-api` (Free Docker, one instance, Frankfurt). Under the API service's Environment page, check the correct secret-file configuration and exact `CORS_ORIGINS=https://missionflow-web.onrender.com`. The API's `/ready` and `/health` should return HTTP 200. Under the static service's Redirects/Rewrites page, the rule is `/*` → `/index.html` (Rewrite). Under Headers, confirm `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` and `Content-Security-Policy`. The generated page supplies the exact API `connect-src`; static secrets are prohibited.

### Cost controls and everyday operation

The Render workspace is Hobby with no payment card and zero pipeline spend limit at the last check. Workspace → Billing lists the included 750 free instance hours, 5 GB bandwidth, 25 services, and 500 build minutes. Review current usage (it may lag real service activity) and the unbilled/projected charge. Workspace → Settings → Build Pipeline contains the spend limit. Do not add a payment method or upgrade a service. The actual free API dashboard exposes 512 MB RAM and a CPU limit. Free service idle sleep can cause the first request to take longer; Round 7 measured 37.8 seconds for natural cold readiness and 39.7 seconds for actual cold browser login and owned portfolio recovery. Avoid scheduled keep-alives and high-volume public stress tests.

In Neon Console select the dedicated `MissionFlow-AI` project, not an unrelated database. Confirm Free, the single read/write compute fixed at 0.25 CU, five-minute idle suspension, and current usage/storage in project consumption. The actual history window is six hours. For risky changes, retain private encrypted backups and verify a restore into a disposable isolated target before considering production migration or rollback. Round 7 performed an exact native PostgreSQL dump/restore drill; it did not restore over cloud records.

Google AI Studio → Rate Limit → the existing Default Gemini Project → 1 Day verifies model eligibility and current shared project activity; Usage and Spend show consumption and charges. The configured model is `gemini-3.5-flash-lite`. The verified Free entitlement is 15 RPM, 250K TPM and 500 RPD. Following the owner's post-Round 7 release adjustment, the app is capped at 8 RPM, 125K input TPM, 450 project attempts/day, and 400 attempts/day per manager. The 50-attempt project headroom allows for other callers. The Round 7 QA budget of 24 attempts remains historical test evidence. Never enable paid billing or change provider merely to bypass a quota. Stop if an allowance is exhausted. The durable DB switch controls dispatch globally, while per-manager and global leases protect expensive work. A rollback preserves the durable budget rather than resetting it.

### Diagnose and recover

| Symptom | Action and evidence |
| --- | --- |
| First access is slow after idle | Make one bounded `/ready` request with a 120-second limit; check Render Deploys and Events. Once ready, retry the ordinary action once. Do not send periodic keep-alive traffic. |
| Build fails or new release is unhealthy | Check the exact failed commit and build logs in Render Deploys. Verify root directories, frozen frontend dependencies and Docker startup. Apply source correction on the approved branch, test, then deploy that SHA when within budget. |
| Migration fails or readiness is 503 | Check Render API Logs for the migration phase and Neon status/consumption. Verify the configured dedicated DB TLS connection and Alembic head. Startup fails closed on migration failure. Do not mark an incomplete schema ready or downgrade the operational ledger. Use an isolated backup/restore drill before recovery. |
| AI rate limit, timeout or disabled response | Check `Retry-After`, AI Studio Free project allowance, request ID and the provider role/status in Render Logs. Preserve the draft/report and retry only after the relevant limit has cleared. If eligibility is uncertain, disable the durable switch and keep manual features available. |
| Stale event or proposal | Reload the event and compare its version/history, regenerate against the latest state, and obtain explicit manager approval. Never force a stale proposal. |
| Sign-in or direct routing breaks | Check the exact API HTTPS origin and CORS, the static SPA Rewrite and actual `/ready`; inspect browser errors without exporting authentication tokens. |
| Secret rotation required | Use provider secret configuration and the dedicated Neon role. Preserve the stable JWT secret unless deliberately invalidating sessions. Update one service's secure configuration and deploy the reviewed commit; never put values in Git or public build settings. Rotate the existing Gemini key only in its Free project, after verification. |

For a release promotion, verify the exact commit in each Render Deploys page and the approved branch. The owner's ongoing release settings use On Commit for both services on `main`. Each service's root directory limits automatic rebuilds to changes under `backend` or `frontend`, respectively, avoiding unnecessary pipeline use for documentation-only commits. Review and test changes before pushing, and keep the pipeline spend limit at zero. To roll back application code, use the last reviewed compatible deployment in the same service, only after checking the migration compatibility and free build allowance. The earlier API commit `b7a48a6` uses the same schema as the drawer fix `1b54031`; rolling the frontend back to `b7a48a6` would reintroduce the diagnosed drawer issue, so prefer the corrected revision or a new verified forward fix. Never use a destructive restore or ledger reset as part of application rollback. The owner's course deployment is a bounded free-tier release without a commercial uptime commitment. Render Hobby logs and metrics are retained for seven days according to [Render logging](https://render.com/docs/logging) and [service metrics](https://render.com/docs/service-metrics); save redacted evidence from the actual test run separately.

### Verified release operating state

On December 19, 2026, all 77 Round 7 acceptance rows passed. The durable AI switch was enabled using the documented authorized CLI after verifying the dedicated Neon database and free entitlements; both database counts remained at eleven actual provider reservations/executions. The one-day AI Studio dashboard independently showed 11/500 RPD, peak 4/15 RPM and 6.94K/250K TPM. The Render Hobby account had no payment card and zero unbilled/projected charges. Public operation retains the application caps and depends on continued Free eligibility. Final evidence/test-only publication does not require a new deployment.
