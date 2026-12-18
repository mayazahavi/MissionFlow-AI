# QA Round 6 API scope inventory

Generated from the current FastAPI route table and OpenAPI security dependencies. 47 product operations include 42 protected operations. The guard column records the executed missing/invalid session and Viewer role assertions in [the security suite](../backend/tests/test_qa_round6_security.py). The workspace and AI workflow tables below document the completed scoped owner, foreign-owner, Viewer and inactive-account results in R6-002C and R6-004A. Manager-only preview and validation endpoints can be read-only for authoritative event state.

`/api/v1/incidents/{incident_id}/analyze` and `/clarify` map to the same interpretation handler as `/interpret`. Framework `/docs`, `/redoc`, `/docs/oauth2-redirect` and `/openapi.json` expose documentation and schema through FastAPI rather than a business endpoint. Frontend legacy convenience links resolve to the current event workspace and account scope; they do not add independent API authority.

| Method and path | Access dependency | Ownership or scope | Version or replay input | Successful response | Executed baseline guard |
| --- | --- | --- | --- | --- | --- |
| `POST /api/v1/auth/login` | Public | Public response contract | — | Token | Public |
| `GET /api/v1/auth/me` | Signed-in | Current session | — | UserRead | 401 × 2 |
| `POST /api/v1/auth/register` | Public | Public response contract | — | Token | Public |
| `POST /api/v1/event-drafts/interpret` | Manager | Current manager draft | — | DraftSession | 401 × 2 · 403 |
| `GET /api/v1/event-drafts/{draft_id}` | Manager | Owned draft | — | DraftSession | 401 × 2 · 403 |
| `PATCH /api/v1/event-drafts/{draft_id}` | Manager | Owned draft | — | DraftSession | 401 × 2 · 403 |
| `POST /api/v1/event-drafts/{draft_id}/clarify` | Manager | Owned draft | — | DraftSession | 401 × 2 · 403 |
| `GET /api/v1/events` | Signed-in | Signed-in owner portfolio/new record | — | List of EventRead | 401 × 2 |
| `POST /api/v1/events` | Manager | Signed-in owner portfolio/new record | Idempotency-Key | EventRead | 401 × 2 · 403 |
| `PATCH /api/v1/events/{event_id}` | Manager | Owned event | If-Match | EventRead | 401 × 2 · 403 |
| `POST /api/v1/events/{event_id}/activate` | Manager | Owned event | If-Match | EventRead | 401 × 2 · 403 |
| `POST /api/v1/events/{event_id}/activities` | Manager | Owned event | If-Match | ActivityRead | 401 × 2 · 403 |
| `POST /api/v1/events/{event_id}/activities/validate` | Manager | Owned event | — | ValidationResult | 401 × 2 · 403 |
| `PATCH /api/v1/events/{event_id}/activities/{activity_id}` | Manager | Owned event → activity | If-Match | ActivityRead | 401 × 2 · 403 |
| `DELETE /api/v1/events/{event_id}/activities/{activity_id}` | Manager | Owned event → activity | If-Match | No body | 401 × 2 · 403 |
| `POST /api/v1/events/{event_id}/archive` | Manager | Owned event | If-Match | EventRead | 401 × 2 · 403 |
| `POST /api/v1/events/{event_id}/complete` | Manager | Owned event | If-Match | EventRead | 401 × 2 · 403 |
| `GET /api/v1/events/{event_id}/history` | Signed-in | Owned event | — | List of AuditRead | 401 × 2 |
| `GET /api/v1/events/{event_id}/incidents` | Signed-in | Owned event | — | List of IncidentRead | 401 × 2 |
| `POST /api/v1/events/{event_id}/incidents` | Manager | Owned event | Idempotency-Key | IncidentRead | 401 × 2 · 403 |
| `PATCH /api/v1/events/{event_id}/planning-rules` | Manager | Owned event | If-Match | EventRead | 401 × 2 · 403 |
| `GET /api/v1/events/{event_id}/resources` | Signed-in | Owned event | — | List of ResourceRead | 401 × 2 |
| `POST /api/v1/events/{event_id}/resources` | Manager | Owned event | If-Match | ResourceRead | 401 × 2 · 403 |
| `PATCH /api/v1/events/{event_id}/resources/{resource_id}` | Manager | Owned event → resource | If-Match | ResourceRead | 401 × 2 · 403 |
| `DELETE /api/v1/events/{event_id}/resources/{resource_id}` | Manager | Owned event → resource | If-Match | No body | 401 × 2 · 403 |
| `POST /api/v1/events/{event_id}/resources/{resource_id}/outages/{incident_id}/restore` | Manager | Owned event → resource → approved incident | If-Match | ResourceRead | 401 × 2 · 403 |
| `POST /api/v1/events/{event_id}/schedule/plan` | Manager | Owned event | If-Match | status · proposals · clarification or reason | 401 × 2 · 403 |
| `GET /api/v1/events/{event_id}/schedule/proposals` | Manager | Owned event | — | List of ProposalRead | 401 × 2 · 403 |
| `POST /api/v1/events/{event_id}/simulate` | Manager | Owned event | Base version in body where applicable | Simulation result and verification | 401 × 2 · 403 |
| `POST /api/v1/events/{event_id}/simulate/interpret` | Manager | Owned event | — | hypothesis · clarification · base version | 401 × 2 · 403 |
| `POST /api/v1/events/{event_id}/simulate/narrate` | Manager | Owned event | Scoped preview receipt | narrative or typed retry error | 401 × 2 · 403 |
| `GET /api/v1/events/{event_id}/snapshot` | Signed-in | Owned event | — | EventSnapshot | 401 × 2 |
| `GET /api/v1/incidents/{incident_id}` | Signed-in | Incident → owned event | — | IncidentRead | 401 × 2 |
| `POST /api/v1/incidents/{incident_id}/analyze` | Manager | Incident → owned event | — | AnalyzeResponse | 401 × 2 · 403 |
| `POST /api/v1/incidents/{incident_id}/cancel` | Manager | Incident → owned event | — | IncidentRead | 401 × 2 · 403 |
| `POST /api/v1/incidents/{incident_id}/clarify` | Manager | Incident → owned event | — | AnalyzeResponse | 401 × 2 · 403 |
| `POST /api/v1/incidents/{incident_id}/confirm` | Manager | Incident → owned event | Base version in body where applicable | IncidentRead | 401 × 2 · 403 |
| `POST /api/v1/incidents/{incident_id}/generate` | Manager | Incident → owned event | — | AnalyzeResponse | 401 × 2 · 403 |
| `POST /api/v1/incidents/{incident_id}/interpret` | Manager | Incident → owned event | — | AnalyzeResponse | 401 × 2 · 403 |
| `GET /api/v1/incidents/{incident_id}/proposals` | Signed-in | Incident → owned event | — | List of ProposalRead | 401 × 2 |
| `POST /api/v1/proposals/{proposal_id}/approve` | Manager | Proposal → owned event and kind | Base version in body where applicable | ApprovalResponse | 401 × 2 · 403 |
| `POST /api/v1/proposals/{proposal_id}/explain` | Manager | Proposal → owned event and kind | — | ProposalRead | 401 × 2 · 403 |
| `POST /api/v1/proposals/{proposal_id}/reject` | Manager | Proposal → owned event and kind | — | ProposalRead | 401 × 2 · 403 |
| `POST /api/v1/schedule-proposals/{proposal_id}/approve` | Manager | Proposal → owned event and kind | Base version in body where applicable | ApprovalResponse | 401 × 2 · 403 |
| `GET /api/v1/system/capabilities` | Public | Public response contract | — | provider · model · configured · simulated · limits · constraints | Public |
| `GET /health` | Public | Public response contract | — | status | Public |
| `GET /ready` | Public | Public response contract | — | status | Public |

## Executed workspace ownership outcomes

Each denied request was followed by independent readback of the current event and the other manager's event. Both snapshots and audit histories matched. The authorized validation may record the Ready status at the same event version. The other authorized writes each advanced one version and added one audit record. The raw matrix is in `backend/data/round6-owned-write-matrix-confirmed.xml`.

| Scoped operation | Owner | Other manager | Viewer | Inactive |
| --- | ---: | ---: | ---: | ---: |
| `PATCH /events/{event_id}` | 200 | 404 | 403 | 401 |
| `POST /resources` | 201 | 404 | 403 | 401 |
| `PATCH /resources/{resource_id}` | 200 | 404 | 403 | 401 |
| `POST /activities` | 201 | 404 | 403 | 401 |
| `PATCH /activities/{activity_id}` | 200 | 404 | 403 | 401 |
| `DELETE /activities/{activity_id}` | 204 | 404 | 403 | 401 |
| `DELETE /resources/{resource_id}` | 204 | 404 | 403 | 401 |
| `PATCH /planning-rules` | 200 | 404 | 403 | 401 |
| `POST /activities/validate` | 200 | 404 | 403 | 401 |
| `POST /activate` | 200 | 404 | 403 | 401 |
| `POST /complete` | 200 | 404 | 403 | 401 |
| `POST /archive` | 200 | 404 | 403 | 401 |

## Executed AI workflow authority outcomes

Every denial was followed by independent request-session readback of both events, History, incident and proposal collections, and the current owned draft. The authorized operation ran in the legitimate lifecycle state. Unscoped create operations use the authenticated actor's own portfolio. Raw report: `backend/data/round6-workflow-matrix-confirmed.xml`.

| Operation | Owner | Other manager | Viewer | Inactive |
| --- | ---: | ---: | ---: | ---: |
| `POST /api/v1/event-drafts/interpret` | 200 | Own creation | 403 | 401 |
| `PATCH /api/v1/event-drafts/{draft_id}` | 200 | 404 | 403 | 401 |
| `POST /api/v1/event-drafts/{draft_id}/clarify` | 200 | 404 | 403 | 401 |
| `POST /api/v1/events` | 201 | Own creation | 403 | 401 |
| `POST /api/v1/events/{event_id}/schedule/plan` | 200 | 404 | 403 | 401 |
| `POST /api/v1/proposals/{proposal_id}/explain` | 200 | 404 | 403 | 401 |
| `POST /api/v1/schedule-proposals/{proposal_id}/approve` | 200 | 404 | 403 | 401 |
| `POST /api/v1/events/{event_id}/incidents` | 201 | 404 | 403 | 401 |
| `POST /api/v1/incidents/{incident_id}/interpret` | 200 | 404 | 403 | 401 |
| `POST /api/v1/incidents/{incident_id}/analyze` | 200 | 404 | 403 | 401 |
| `POST /api/v1/incidents/{incident_id}/clarify` | 200 | 404 | 403 | 401 |
| `POST /api/v1/incidents/{incident_id}/confirm` | 200 | 404 | 403 | 401 |
| `POST /api/v1/incidents/{incident_id}/generate` | 200 | 404 | 403 | 401 |
| `POST /api/v1/proposals/{proposal_id}/reject` | 200 | 404 | 403 | 401 |
| `POST /api/v1/proposals/{proposal_id}/approve` | 200 | 404 | 403 | 401 |
| `POST /api/v1/events/{event_id}/resources/{resource_id}/outages/{incident_id}/restore` | 200 | 404 | 403 | 401 |
| `POST /api/v1/incidents/{incident_id}/cancel` | 200 | 404 | 403 | 401 |
| `POST /api/v1/events/{event_id}/simulate/interpret` | 200 | 404 | 403 | 401 |
| `POST /api/v1/events/{event_id}/simulate` | 200 | 404 | 403 | 401 |
| `POST /api/v1/events/{event_id}/simulate/narrate` | 200 | 404 | 403 | 401 |

## Declared response fields

- **ActivityRead** — `id`, `event_id`, `code`, `title`, `description`, `starts_at`, `ends_at`, `duration_minutes`, `room_id`, `expected_attendance`, `priority`, `locked`, `setup_minutes`, `teardown_minutes`, `status`, `required_capabilities`, `resource_requirements`, `assignments`.
- **AnalyzeResponse** — `incident`, `proposals`, `provider_mode`, `simulated`.
- **ApprovalResponse** — `event_id`, `previous_version`, `new_version`, `audit_id`, `proposal_id`.
- **AuditRead** — `id`, `event_id`, `incident_id`, `proposal_id`, `actor_id`, `actor_name`, `action`, `origin`, `old_version`, `new_version`, `diff`, `request_id`, `created_at`.
- **EventRead** — `id`, `name`, `slug`, `description`, `timezone`, `starts_at`, `ends_at`, `status`, `version`, `venues`, `activity_count`, `expected_attendance`, `created_at`, `updated_at`.
- **EventSnapshot** — `planning_rules`, `event`, `resources`, `activities`, `dependencies`, `validation`.
- **IncidentRead** — `id`, `event_id`, `activity_id`, `raw_text`, `type`, `status`, `interpretation`, `interpretation_version`, `recovery_plans_valid_until`, `analysis_needs_review`, `confirmed_facts`, `error_code`, `error_message`, `created_at`, `updated_at`.
- **ProposalRead** — `id`, `incident_id`, `kind`, `event_id`, `base_version`, `title`, `summary`, `changes`, `validation`, `impact`, `score`, `status`, `explanation`, `agent_metadata`, `created_at`, `approved_at`.
- **ResourceRead** — `outages`, `effective_capacity`, `id`, `event_id`, `venue_id`, `code`, `name`, `kind`, `capacity`, `quantity`, `capabilities`, `availability`, `metadata_json`, `is_active`.
- **Token** — `access_token`, `token_type`, `user`.
- **UserRead** — `id`, `email`, `full_name`, `role`.
- **ValidationResult** — `feasible`, `violations`, `checked_rules`.
