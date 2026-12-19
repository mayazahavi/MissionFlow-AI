# MissionFlow AI v4

MissionFlow is an event operations workspace for defining events, assigning resources, validating schedules, resolving incidents, and simulating disruptions. The React client uses a FastAPI API backed by SQLAlchemy, Alembic, and PostgreSQL or local SQLite.

The reliability update adds durable approved outages, early resource restoration, and cross-room scheduling requirements. Existing resolved incidents with confirmed resource windows participate after `alembic upgrade head`. The migration retains approved changes and marks pending previews stale so they can be generated again against the shared validator.

See [the reliability walkthrough](docs/reliability-walkthrough.md) for Windows restart commands, a multi-incident smoke test, and opt-in live Gemini tests.

## Course deployment

Open the [live MissionFlow AI application](https://missionflow-web.onrender.com) and register a personal account to explore the manual and AI-assisted workflows. Both Render services deploy changes from `main` automatically. The Free service may take longer to respond after periods of inactivity. See the [deployment runbook](docs/deployment.md) and [Round 7 verification report](docs/qa-round-7.md) for the architecture, quota limits and verified acceptance evidence.

## Local setup on Windows

Use Python 3.12, Node.js 24 LTS and pnpm 11.25.0. The project also supports Python 3.11–3.13. Python 3.14 is outside the supported dependency range.

The prepared Windows workspace already has a working `backend/.venv` and the frontend dependencies. Reuse them for local startup. For a clean checkout, follow the dependency setup below.

### Backend

From the repository root in PowerShell:

```powershell
Set-Location backend
if (-not (Test-Path .venv\Scripts\python.exe)) { py -3.12 -m venv .venv }
.venv\Scripts\python.exe -m pip install -e ".[dev]"
New-Item -ItemType Directory -Path data -Force | Out-Null
if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
  $missionFlowJwt = .venv\Scripts\python.exe -c 'import secrets; print(secrets.token_urlsafe(48))'
  Add-Content .env "`nJWT_SECRET=$missionFlowJwt"
}
.venv\Scripts\python.exe -m alembic upgrade head
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

A clean checkout uses `backend/data/missionflow-v4.db`. The original `backend/data/missionflow.db` is preserved. For a legacy database with real records, stop its writers, back it up, and test migration on a copy. If the copy has exactly the initial schema and was created by the v3 application's automatic schema creation, it has no Alembic revision. Point `DATABASE_URL` at the verified copy and run `python -m alembic stamp a5dd28950c9b` once before `upgrade head`. If the copy already has a revision, run `upgrade head` directly. Confirm row counts and ownership after migration. Keep any old demo database separate from production data.

### Frontend

Open a second PowerShell terminal at the repository root:

```powershell
Set-Location frontend
corepack enable
pnpm install --frozen-lockfile
pnpm dev --host 127.0.0.1
```

Open [MissionFlow at http://127.0.0.1:5173](http://127.0.0.1:5173). Select **Sign in** for an existing account or **Get started** to create an account with a password of at least 12 characters. **My Events** starts empty. Under **Create Event**, create a manual or AI-assisted draft. Find the schedule backlog and timetable under **Schedule**. On desktop, use the button beside the breadcrumb to collapse or expand the sidebar. On mobile, open navigation from the menu button. The API has local [liveness](http://127.0.0.1:8000/health), [database readiness](http://127.0.0.1:8000/ready), and [OpenAPI docs](http://127.0.0.1:8000/docs).

### Gemini configuration

Open `backend/.env` and add your key directly after the equals sign in `GEMINI_API_KEY=`. Save locally and restart the backend. The key stays server-side. Keep it out of chat, terminal command arguments, screenshots, frontend variables, Git and hosting build settings.

The selected model is `gemini-3.5-flash-lite`. The local application defaults to 15 RPM, a conservative input budget of 250,000 bytes approximating the configured TPM guard, and 500 RPD. The course deployment on Render uses a durable PostgreSQL project-wide limit of 8 RPM, 125,000 input units per minute and 450 RPD, with a separate limit of 400 RPD per manager. Google quotas are assigned to the project and shared with the project's other callers. In [Google AI Studio API Keys](https://aistudio.google.com/api-keys), select the project that owns the key. Confirm the project is on the Free tier and review the model's active allowances in [AI Studio Rate Limits](https://aistudio.google.com/rate-limit). Change the `AI_REQUESTS_PER_MINUTE`, `AI_INPUT_TOKENS_PER_MINUTE`, `AI_REQUESTS_PER_DAY` or `AI_REQUESTS_PER_MANAGER_PER_DAY` variables to stay within the verified allowances.

From `backend`, check the model metadata without generating content:

```powershell
.venv\Scripts\python.exe -m app.scripts.verify_gemini
```

A successful response verifies that your key can read the selected model's metadata and that it advertises `generateContent`. Run the workflow below to verify generation, schemas, Hebrew and English input, and all six agent roles. With an empty key, ordinary manual workflows are available and AI actions return an explicit configuration error. The optional legacy OpenAI provider is selected only by an explicit server configuration. Mock mode is restricted to `ENVIRONMENT=test`.

The API defaults to one in-flight AI workflow per manager and five per process (`AI_MAX_CONCURRENT_WORKFLOWS`). Ordinary event writes and reads use separate paths. `AI_WORKFLOW_BUSY` and `AUTH_RATE_LIMIT` include `Retry-After`. Keep a single API worker until rate and admission limits are coordinated across workers. The default request-body cap is 1 MiB (`API_MAX_BODY_BYTES`). These server limits are separate from Gemini's project quota.

## Run all four AI workflows on a new event

Review the facts and required scheduling gaps in an incident before generating recovery plans. Reanalyze pending incidents created before the updated review contract. Approved event rules appear under **Saved scheduling requirements** in Schedule. Staff assigned to a required role need that role on their Resources record.

In the Create Event wizard, review room availability, staff shifts and equipment windows before confirming resources. Event hours provide the default for resources with no explicit windows. Activity requirements distinguish room features from staffing and equipment. The planner chooses eligible staff and equipment within their confirmed hours and quantities. For existing events created before this update, re-enter any availability or requirements that the earlier draft omitted. See [the functional QA report and manual checklist](docs/functional-qa-followup.md).

Activities can be saved before their time or room is assigned. When the assistant suggests a time zone, confirm it in **Event details**. The draft keeps the entered local dates and times. The [comprehensive regression report](docs/comprehensive-regression-followup.md) includes the availability boundary and parallel equipment tests.

1. **AI Event Creator.** Open **New event → Create with AI**. Use the following brief as test input. Generate the draft, inspect the structured fields and questions, answer any missing questions, and check the updated fields. Keep the event timezone set to UTC for this test. Confirm the two room placeholders if they were extracted, or create the rooms in Resources afterward. Save with **Create draft**.

   > Create an event named Product Operations Summit on 20 May 2027, from 09:00 to 17:00 UTC at City Conference Centre. There are 100 expected attendees. Main Hall holds 160, and Hall B holds 120. Opening keynote lasts 45 minutes for 100 guests, and Expert panel lasts 45 minutes for 100 guests.

2. **AI Schedule Planner.** Check that Main Hall and Hall B exist with capacities and that both activities have 45-minute durations. In **Schedule → AI Planner**, ask “On 20 May 2027 UTC, schedule Opening keynote at exactly 10:00 in Main Hall and Expert panel at exactly 11:30 in Main Hall.” Review the preview and apply it. In **Saved scheduling requirements**, remove the keynote rules so it can move during the next test. In the activity details, lock **Expert panel** at 11:30. Use **Validate schedule**, then go to **Settings → Activate event**.
3. **AI Incident Resolver.** Report this incident and run Analyze. Check that the same incident reopens after refresh. Verify the target, 30-minute delay and fixed panel. Select **Confirm facts** and then **Find recovery plans**. Review the ranked options and select an option satisfying the fixed panel and the speaker's arrival. In the exact-diff confirmation, approve one option and confirm the schedule is updated. In **History**, verify the actor and one new plan version for the approval.

   > דובר הפתיחה של Opening keynote יגיע באיחור של 30 דקות. Expert panel חייב להישאר בשעה ובחדר המקוריים. חייבות להיות לפחות 15 דקות בין סיום Opening keynote לתחילת Expert panel.

4. **AI Scenario Simulator.** Open **Simulations** and enter “What if Hall B becomes unavailable on 20 May 2027 from 10:15 to 12:00 UTC?” Review the extracted resource and times and run it. If your approved keynote still uses Main Hall, use Main Hall in the scenario to exercise an affected room. Check the diagnostics and AI explanation, then confirm the active schedule version and history are unchanged.

Capture the response request ID and corresponding server role/model logs for each step. A quiet app run typically uses one call for the draft, three for scheduling, four to six for incident recovery, and two for simulation, with additional calls when clarifying or retrying.

## Docker and cloud

Copy and configure `backend/.env` as above, then run from the repository root:

```powershell
docker compose -f infrastructure/docker-compose.yml up --build -d
docker compose -f infrastructure/docker-compose.yml ps
```

Open [MissionFlow at http://127.0.0.1:8080](http://127.0.0.1:8080). Compose starts PostgreSQL in a named volume, runs Alembic before starting the Backend, and serves the built frontend through an Nginx API proxy. `docker compose -f infrastructure/docker-compose.yml down` stops the services and retains the database volume.

See [Cloud deployment](docs/deployment.md) for the Render Static Site, Render Docker API and Neon PostgreSQL configuration, free-tier account gates and post-deploy checks. [QA Round 7](docs/qa-round-7.md) and its [cloud inventory](docs/qa-round-7-cloud-inventory.md) track actual deployment readiness and verified service status.

## Tests and dependencies

- Backend with the development dependencies installed: `.venv\Scripts\python.exe -m pytest -q` from `backend`.
- Frontend from `frontend`: `pnpm test`, `pnpm typecheck`, and `pnpm build`.
- E2E from `frontend`: `pnpm exec playwright install chromium` once, then `pnpm test:e2e`. The harness runs test-only Mock AI with a fresh SQLite database. Set `MISSIONFLOW_BACKEND_PYTHON` if the Backend environment is in another location.
- [QA Round 3](docs/qa-round-3.md) and its [completion matrix](docs/qa-round-3-completion.md) include the browser regression, standalone Gemini checks and execution evidence.
- [QA Round 5](docs/qa-round-5.md) records the remaining-screen verification and bounded Gemini cases. The [checkpoint](docs/qa-round-5-progress.md) records remaining acceptance work.
- [QA Round 6](docs/qa-round-6.md) records the completed local quality gates, actual Gemini runs, isolated database checks, [100-case verification matrix](docs/qa-round-6-verification.md), and remaining deployment prerequisites.
- Secret scan on Windows from the root: `.\tests\secret-scan.ps1`.
- Python adds `tzdata` for IANA time zones on Windows and on minimal hosts. The implementation uses the existing React, TanStack Query, Radix Dialog, Tailwind CSS, Lucide, FastAPI, SQLAlchemy, Psycopg, OR-Tools and HTTPX dependencies. The optional OpenAI SDK remains available. Gemini requests use the native REST interface through HTTPX.
- [Implementation progress](IMPLEMENTATION_PROGRESS.md), [requirements traceability](docs/requirements-traceability.md), and [test evidence](tests/test-run-ledger.md) record current validation and release gaps.

Conference imagery in the product is generated for illustrative use and labeled as such.
