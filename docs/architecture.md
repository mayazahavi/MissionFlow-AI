# MissionFlow v4 architecture

## User and plan authority

React acquires an authenticated bearer session from FastAPI. The browser keeps the token in tab-scoped session storage and clears it and the event query cache on sign-out. FastAPI checks the user and manager role where a write requires it. Every event-scoped endpoint resolves an event owned by the authenticated caller. Incidents and proposals additionally check their parent event, and nested activity and resource IDs are validated against that event's snapshot.

SQLAlchemy persists UTC times even when SQLite's native column type returns a naive datetime. React formats entered and stored times in the event's IANA time zone. PostgreSQL is required in production. SQLite supports local development. Alembic preserves the initial schema revision and migrates existing records without a reset.

Event creation and report creation accept an owner-scoped `Idempotency-Key`. Plan mutations use `If-Match` or a proposal's `base_version`. Optimistic version columns guard writes on both engines, and proposal approval also locks the event row on PostgreSQL. Each committed change records the actor, version and actual diff in the transaction. Incident interpretation and confirmation update the incident revision without increasing the plan version.

## Workflows and constraints

| Workflow | Provider roles | Decision authority |
| --- | --- | --- |
| W1 Event Creator | Event Setup | Structured editable draft with explicit manager save |
| W2 Schedule Planner | Planning, Logistics, Impact Narrator | CP-SAT, independent validation, immutable preview and explicit approval |
| W3 Incident Resolver | Incident Analyst, Planning, Logistics, Impact Narrator | Explicit facts confirmation, deterministic search and ranking, immutable proposals, fresh transaction at approval |
| W4 Scenario Simulator | Scenario, Impact Narrator | In-memory hypothesis and bounded solver alternatives with no commit path |

HTTPX calls the native Gemini REST endpoint with the configured API key in the request header. Pydantic validates structured results again. Timeouts, retry limits, quota and prompt size are managed centrally. Provider calls do not receive write tools or data from another account. Missing credentials and provider failure return typed errors, and the manual workflows remain available. Logs and `ai_executions` record workflow, correlation, event/version, role, provider/model, outcome, duration, and reported token counts. Neither stores prompts, provider responses or keys.

CP-SAT constructs proposals with real room, staff and equipment IDs. The constraint service checks the plan separately for room and equipment availability, staffing overlap and capability, capacity, buffers, event operating span, precedence, protected activities, and confirmed incident restrictions. W2 and W3 approval repeat validation on the current data. Recovery ranking uses normalized deterministic scores and canonical diffs, returning up to three options. A W4 hypothesis can be tested repeatedly and never becomes a proposal.

## Navigation and compatibility

The public routes are `/`, `/login`, and `/register`. Authenticated routes start at `/events`, and the event workspace contains overview, schedule, resources, incidents, simulations, history and settings. Legacy `/app/events/*` links redirect, and the legacy analyze endpoint now maps to interpretation only. Recovery plans use the nested incident route. Old unconfirmed recovery proposals are marked stale during the v4 migration. Ordinary v4 accounts start empty.
