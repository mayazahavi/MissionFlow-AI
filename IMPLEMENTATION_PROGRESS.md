# v4 implementation and verification

## QA Round 4

- Round 4 closed with 152 backend passes, 71 distinct controlled Chromium cases and all eight real Gemini scenarios verified. Round 3 controlled regression passed 31 cases.
- Simulation reviews now validate event ownership, version, resource eligibility, quantities, operating windows and approved outages before running recovery on an isolated snapshot.
- Each returned recovery option is independently verified and ranked from computed impact. Scenario clarification, stale results, solver limits and narration-only retry have distinct states.
- The [Round 4 verification report](docs/qa-round-4.md) separates real Gemini, controlled Chromium, backend checks and remaining evidence. See the [checkpoint log](docs/qa-round-4-progress.md) for the latest executable run and next outstanding cases.

## QA Round 3

- Confirming the event time zone now normalizes and saves extracted availability for rooms, staff and equipment. Drafts retain local clocks for time-zone edits and keep ambiguous dates open for review.
- Equipment incidents record the unavailable quantity. Shared capacity checks enforce approved and hypothetical outages in the solver, schedule validation and approval. Resources shows effective capacity and restoration links back to the incident in History.
- Recovery preserves existing requirements and approved assignments, filters redundant alternatives and reports measurable differences. Confirming revised facts invalidates older previews. Incident follow-up keeps its input after provider failures.
- Equipment outages can identify numbered units. Overlapping reports count each named unit once and restoration leaves other active reports in effect.
- Proposal approval reports authoritative constraint failures, including approved room outages and actual versus required dependency gaps. Rejected approvals preserve the schedule, version and audit.
- The [Round 3 report](docs/qa-round-3.md) and [completion matrix](docs/qa-round-3-completion.md) record root causes, executable checks, verification results and remaining coverage gaps.

## Comprehensive regression follow-up

- Event creation validates explicitly listed activities and records optional scheduling preferences separately. Suggested time zones require confirmation while draft wall-clock values stay intact.
- Planning grounds exact local times and leaves supply and availability to CP-SAT and independent validation. Redundant scheduling bounds are normalized. Exact infeasibility can identify the limiting resource, time window or quantity.
- Schedule activity rectangles represent their exact time intervals at every zoom level. The complete names and clocks of short activities remain available by focus or hover.
- See [the regression report](docs/comprehensive-regression-followup.md) for root causes, verification and manual retest instructions.

## Overview and functional QA follow-up

- Reworked Overview into three linked metrics, a focused action list, a planning checklist or live schedule preview, and the latest audit entry. Full schedule, incident, resource and history details remain in their dedicated screens.
- Event setup retains explicit resource windows and separates activity room features from staffing and equipment demands. The wizard supports editable windows, persistent confirmation and explicit bulk confirmation. Lengthy briefs use separate extraction and scheduling-requirement calls.
- Added `v4_resource_requirements` for persisted activity demands. CP-SAT selects eligible inventory and the independent validator verifies availability and quantities before approval. SQLite migration was verified on a copy and applied locally after a backup.
- The functional QA report tracks each finding, test evidence and a manual retest. See [the follow-up report](docs/functional-qa-followup.md).

## Scheduling and incident correctness

- Incident review records structured scheduling requirements and the manager's clarification history. Partial outage fields survive follow-up answers. A reported gap that lacks a matching rule requires review. Older pending analyses need to be analyzed again with the current contract.
- Approved timing and room requirements are checked by the solver and by the independent validator. Managers can review or remove a saved requirement in Schedule. A removal checks the event version and is recorded in History. Simulation rules stay in the hypothetical snapshot.
- The solver uses the same disruption scales as the displayed score for timing, room and resource changes. Explicit planner preferences can influence the schedule. The solver can return a feasible candidate when its search budget expires.
- Simulation impacts use actual changes and the occupied room interval, including setup and teardown. A required staff role needs an explicit matching role on the resource. An invalid or missing time zone in an AI draft prompts for review before the event is created.
- Final verification on 7 December 2026 passed 53 Backend tests, nine Frontend unit tests, the production build and 14 browser tests. Eight duplicate tablet journeys were skipped by configuration. The separate live Gemini run passed all three tests, covered all four workflows and six roles, and peaked at eight generation attempts per rolling minute. See [the test ledger](tests/test-run-ledger.md) for coverage and the remaining environment checks.

## Predeployment review fixes

- Incident responses expose the validity window for current recovery plans. Proposal reads exclude expired plans and plans from older event versions. Overview, the incident queue and direct plan links use this information to guide managers back to review. Approved plans remain available in incident history.
- Draft edits save the selected time zone alongside correctly converted timestamps. Tests exercise changing the time zone, saving progress, clarifying and reopening the draft.
- Event and incident creation retain an unconfirmed submission in the current browser tab. The recovery action replays the original body and key. The database claims the key and saves the record in the same transaction, using the existing receipt table.
- Transient provider errors use a bounded retry and honor short retry hints. Quota responses do not trigger extra calls. When available, the API and UI communicate the wait before another attempt. Removed the unused Options page alias, old incident-list CSS, Recharts and the unused Gemini SDK package.
- Verification on 7 December 2026 covered 48 Backend tests, nine Frontend unit tests and 13 browser tests. Seven duplicate tablet runs were skipped by the project. Browser coverage included a real test-server commit with a lost response, a reload, and a successful replay without a duplicate record. SQLite backed the automated tests.
- Live `gemini-3.5-flash-lite` covered all four workflows and six roles. The incident and scenario run passed. The draft-to-schedule workflow initially reached the retry limit during a provider 503 and passed on a paced rerun. Peak test usage was eight generation attempts in one minute. No migration is required for these changes.

## Incident queue

- The incident list summarizes reports using the same response stages as Overview. The stage cards and status selector filter the queue, with a clear action when no reports match.
- Queue rows show a short incident title, the report type when known, the next action, and the last update in the event's time zone. Search still matches the original report text, and the complete report remains available from the incident details.

## Event operations dashboard

- The overview opens with an event briefing and linked metrics for scheduled activities, incidents, resources, and expected attendance. The room chart uses the event's local day and shows stored assignments, approved outages, and the current time when the event is live. Multi-day events have a date switcher.
- Readiness is a flow of linked planning milestones. Incident response shows counts by stage with links to the incidents that need review. Resource availability includes active room, staff, and equipment counts and approved outage windows. Recent changes still link to readable history.
- Research referenced the metric links in [EventMobi's Overview](https://help.eventmobi.com/en/knowledge/experience-overview-dashboard), the concise reporting visuals in [Cvent](https://www.cvent.com/en/event-management-software/event-reporting), and the readiness and blocker visualization in [Asana Dashboards](https://asana.com/resources/dashboards).
- The production build and nine unit tests passed. The full browser suite passed ten tests with four project-defined skips. A final focused browser run checked desktop, tablet, and phone layouts, long room and activity labels, event-local session times, and switching between two event dates. Unit tests covered daylight-saving boundaries and the effective end of restored outages.

## Overview and history presentation

- The overview uses separate cards for activity, room, incident, and staff counts. Open incidents show a short title and readable review status. Recent changes show the affected activity or event and the local time, with links to the related history entries.
- Removed the technical-details panel, request and proposal IDs, and version badges from the history interface. The event header shows the status. History still displays the original changes in readable fields.
- The production build, six unit tests, and ten browser tests passed. A focused browser rerun verified the overview panels' desktop alignment, populated incident and change rows, and the absence of technical details from the History drawer on desktop, tablet, and phone.

## Populated-screen layout review

- Workspace headers now take less vertical space, and the overview gives the photo its own space beside the event heading. Metrics appear near the title. Incident summaries use short descriptions and user-facing retry states. The full report is available on the incident screen.
- History uses compact rows that identify the event or activity affected by a change. Its drawer shows the actor, event-local time, and a readable change summary. Long descriptions and detailed collections are available on demand. The drawer header stays visible while the content scrolls.
- Page navigation resets the scroll position. At narrow widths the draft preview expands on demand, calendar room names remain visible during horizontal scrolling, and scenario review keeps the description editor collapsed.
- Verified the production build and six frontend unit tests. The browser suite passed ten tests with four project-defined skips. The populated-screen test covered 1280×550, 820×740, and 360×640 viewports with long event names, English and Hebrew reports, event-local timestamps, and populated audit, resource, and activity drawers. A final focused rerun also checked that the report's submit button fits the short desktop window and the overview heading scales on phones.

## Overview and proposal review

- The event overview gives open incidents and the current planning or live agenda priority. Event counts appear in a compact linked row, and recent changes use a lighter panel.
- Schedule previews, recovery options and simulation results lead with the timeline and the AI explanation. The viewer uses stored before and after values for changed fields, including after approval. A scenario consisting of outages gets an outage timeline. Impact metrics, constraint details, and the change table remain available in the review. On phones, recovery options scroll within their own row to give the timeline more space.
- The landing page uses four labeled product examples featuring the event draft, room timeline, recovery comparison, and simulation result.
- The production build and six frontend unit tests passed. The browser suite passed nine checks with three project-defined skips. A focused rerun verified mobile keyboard access to recovery options, schedule comparison before and after approval, and simulated outage labels. The browser suite used the isolated test AI provider. All four public product examples also fit the running site at 360 pixels wide.

## Shared visual refresh

- The public pages and signed-in workspace share a midnight, warm off-white and teal palette. Navigation stays light, with the existing desktop icon rail and mobile drawer. The same colors and compact components carry through the forms, AI panels, dialogs, status indicators, schedule and comparison timelines.
- The landing page uses [a new ImageGen keynote illustration](frontend/public/imagery/summit-stage.jpg) with teal stage lighting and warm wood. Four distinct diagrams illustrate the AI capabilities. Sign-in and registration use the shared centered form with a legible home link and a visible venue backdrop. The event overview and portfolio share cover selection, and event covers are marked as illustrations.
- The production build, six frontend unit tests and nine Playwright checks passed. Three Playwright runs were skipped by project rules. The workspace was checked at 1093×570 and 360×640. The running site's landing, sign-in and registration pages also rendered at 360×640 with no horizontal overflow. The end-to-end suite used an isolated database and a test AI provider.

## Public pages and responsive workspace

- Event workspace pages now share the portfolio banner, icon-led section headings, and compact filters. Overview and simulation metrics use real event data, incident and audit entries use responsive cards, and the schedule keeps its timeline prominent. These changes affect presentation and copy. The production build, six unit tests and nine browser tests passed. Desktop and narrow mobile verification covered all seven workspace sections and the report form.
- **My Events** now uses cover photography, an event-local date range, and compact details for the venue, status, activities and expected attendance. The cover is selected from the event title or description in English or Hebrew, with a stable general cover for unrecognized topics. Covers are labeled as illustrative. ImageGen provided two original assets, [AI auditorium](frontend/public/imagery/event-ai.jpg) and [cybersecurity expo](frontend/public/imagery/event-cyber.jpg). The briefs requested professional event photography with no on-image lettering or brands, showing a violet stage and speaker for AI and a blue-lit exhibition aisle for cybersecurity.
- The portfolio redesign passed the production build, six unit tests and nine Playwright checks, with three project-defined skips. The portfolio test verifies both topic covers, fallback stability across reload, one displayed date for a single event-local day, venue search, status filtering, mobile width, and opening an event.
- **Create Event** shares the portfolio header and cover selection, uses shorter setup prompts, and groups review details into small panels. The side preview shows dates, time zone and description as they are entered. The setup buttons sit at the end of the form in normal document flow.
- The landing page uses a full-width conference photo with the headline and actions overlaid on it. Signed-out visitors follow **Get started** to **Sign in**. The account pages center the shared form over a quiet venue backdrop and keep the link to create an account or sign in immediately below the primary action.
- The public header now offers **Sign in** and **Sign up** directly. Below the hero, four illustrated feature cards explain the event workflow, followed by a photo panel showing the approval steps. The shared logo uses the product's violet palette and a single-line wordmark. The account pages use a clearer venue image and a high-contrast **Back to home** control.
- The light workspace navigation offers a persistent icon rail and a keyboard-accessible mobile drawer. Compact shared headers, cards, fields and comparison panels give shorter viewports more working space. Activity drawers keep their action rows accessible. Event forms group the optional description below scheduling details. Activity forms use expandable sections for additional details, staffing and dependencies. The Schedule starts in List view on narrow phones.
- Sign-in failures remain next to the account form. Success feedback covers signing in, creating an account and signing out, plus event and incident actions. Network failures use a clear shared message.
- Built-in ImageGen created [the keynote illustration](frontend/public/imagery/keynote-stage.jpg) for the landing page. The brief requested a photorealistic editorial view of an audience and keynote presenter in a contemporary auditorium, with wood fins, lavender stage lighting and daylight on the right. The composition was centered for mobile crops and excluded on-image lettering, logos, watermarks and interface elements.
- Verification passed the production build, six frontend unit tests and seven Playwright checks. Three tablet runs were skipped by the project rules. Playwright checked the headline overlay and centered account forms. The responsive check covered a 1093×570 desktop window and 360×640 phone viewport, including the registration submit button, visible event timing fields, the activity drawer, desktop navigation persistence, mobile keyboard focus and Escape, and the absence of document-level horizontal overflow on the workspace routes. Playwright used a separate test database and test AI provider.

## Reliability follow-up

Work proceeds through approved resource outages and shared validation, provider contracts, cross-room constraints and ranking, guided drafting and comparison UI, followed by isolated API and browser regression. Approved incident facts define the stored outage window. A separate restoration timestamp can shorten that window without reopening the incident. Existing resolved records contribute their confirmed outage automatically.

| Area | Implementation |
| --- | --- |
| Resource continuity | `backend/app/services/constraints.py`, `schedule_solver.py`, `approval.py` and `backend/app/api/resources.py` enforce approved outages across planning, incident recovery, approval and isolated simulation. Resources and Schedule show the windows. Restoring a resource updates the event version and History. |
| AI contracts | `backend/app/ai/incident_facts.py`, `contracts.py`, `agents.py` and `providers.py` separate extracted clock times from canonical event timestamps, ground references and distinguish clarification from a provider or format failure. Invalid output can trigger a bounded repair attempt. |
| Planning and ranking | `backend/app/services/planning_rules.py` and `plan_description.py` store and explain precedence, exclusive sessions and non-overlap. CP-SAT and independent validation enforce the same rules. Disruption accounts for absolute movement, assignment changes and priority. Alternatives must differ in placement or by a meaningful time shift. |
| Guided draft | `backend/app/ai/draft_merge.py`, `backend/app/api/planning.py` and `frontend/src/pages/CreateEventPage.tsx` preserve stable draft IDs, update shortened names, carry scheduling preferences, capture resource features and staff roles, and let the manager save or approve the edited draft. |
| Workspace | `frontend/src/layouts/WorkspaceLayout.tsx`, `frontend/src/components/ComparisonTimeline.tsx` and the workflow pages provide collapsible navigation, approved outage strips, before/after comparisons and editable simulation results. Dates and times render in the event time zone. |
| Migration | `backend/alembic/versions/v4_availability.py` adds restoration and stored rules. Previous approved incident facts remain the source of historical outages. Legacy pending previews are re-generated under the new validator. `/ready` compares the installed migration heads to the database. |

The preserved local screenshot event already stored 17:22–20:22 Asia/Jerusalem and a one-minute keynote in its creation audit. The audit does not identify whether those inputs originated in a manual field or an AI draft. Its approved Main Hall outage is now projected as 17:00–19:00 in the event time zone. See [the walkthrough](docs/reliability-walkthrough.md) and [test results](tests/test-run-ledger.md).

## Implementation sequence

| Phase | Baseline gaps | Implemented |
| --- | --- | --- |
| 1. Foundation | Login only, unscoped queries, demo and mock defaults, incomplete resource mutations | Registration, current identity, owned-event and child-route checks, empty portfolios, real CRUD, soft lifecycle, database migration, UTC handling, event/incident concurrency and creation idempotency. |
| 2. Product planning | Single legacy workspace, incomplete activity UI and no real event setup/schedule workflows | S01–S07 and S10–S11 routes, guided manual and AI event creation, review and clarify, room timeline and backlog, activity/assignment/dependency forms, typed validation, explicit activation, stored W2 previews and approval. |
| 3. Incident recovery | One combined analysis/generation step and planner-only AI | Stored report, separately resumable interpretation, confirmation and generation, read-only Planning and Logistics roles, exact validated comparison, atomic approval and audit, deep links, expiry and stale handling. |
| 4. Simulation and UI | Typed manual edits and legacy demo UI | AI scenario interpretation and editable hypothesis, isolated validation and CP-SAT alternatives, Impact Narrator, responsive workspace and public layouts, English UI with bidirectional text input, conference visual. |
| 5. Cloud preparation | PostgreSQL-only Compose and demo production defaults | Separate web/API images, full Compose environment with persistent PostgreSQL, health/readiness routes, production origin and secret configuration, Render and Netlify setup, cloud deployment guide. |

See [traceability](docs/requirements-traceability.md) for FR and NFR coverage, [test evidence](tests/test-run-ledger.md) for actual results and [README](README.md) for setup and live-provider walkthrough.

## Decisions

- Reused `events.created_by_id` as the owner key, so existing IDs and ownership links are preserved. The original v3 SQLite database stays at its original path. A separate v4 development database starts clean. The migration can upgrade a verified copy of an older database.
- Used native Gemini `generateContent` with HTTPX and JSON Schema to share a transport across the six agents. The agents receive owned, compact snapshots or verified diff data. No tool call is needed for these supplied snapshots. The model has no database or write tools.
- CP-SAT models time, buffered room capacity and availability, staff shifts, equipment units, locked activities, dependencies and confirmed incident restrictions. A second deterministic check determines proposal eligibility and runs again at approval.
- Scoring weights default to 40/30/20/10. Normalize changed activities and room moves by non-cancelled activity count, delay by operating minutes, and staff reassignment by assignment count, all with a minimum denominator of 1. The solver seed, time budget and score weights are configurable.
- The process maintains a conservative local quota guard with a Pacific-day reset. Gemini remains the authority for actual tokens, quota and provider access. Use one Backend worker/process until a distributed guard is added.
- The walkthrough uses one activity and two rooms for the browser regression. A separate 22-activity fixture exercises more complex conflicts. Neither is preloaded in the product.
- The conference illustration was generated with ImageGen and is labeled wherever it appears as a photograph. Prompt: wide real-looking editorial photograph of a premium conference seen from the rear, with a visible presenter at right, blue and violet lighting, dark auditorium shadows, warm architectural texture, and no text, logos or interface. Asset: `frontend/public/conference-illustration.png`.

## Release work

- Gemini metadata and live W1–W4 integration passed on 3 December 2026, including all six roles. The live scenario covered a Hebrew incident report, three feasible recovery options, an audited approval and a simulation that left the schedule unchanged. See the test ledger.
- The project's billing tier and exact active quotas still require inspection in Google AI Studio. Ambiguous event draft clarification has automated fixture coverage.
- Run the Docker images and full Compose under a Docker-enabled host and perform the post-deploy HTTPS checks once deployment is approved.
- Complete a screen-reader walkthrough and a WCAG 2.2 AA audit. Keyboard focus and narrow-width browser smoke tests cover a narrower set.
- Event creation requires a valid event date range to create a committed draft. Resource availability windows and fine-grained staffing and equipment assignments are editable from the workspace after draft creation. Optional per-event photo upload, reusable scenario templates and saved simulation history are deferred.

## Confirmed verification

- 28 Backend tests, 5 Frontend tests, production TypeScript/Vite build and 3 Playwright checks passed.
- Local production-mode PostgreSQL migration and API smoke passed. The legacy SQLite copy was migrated with the original record IDs intact and no broken foreign keys.
- At 25 activities, the measured validation p95 was 2.474 ms warm and 15.624 ms including a database snapshot reload.
- The prepared Windows virtual environment was repaired in place to point at the installed Python 3.12 runtime. The local development ports and normal key-empty Gemini configuration were verified.

## Workspace design refresh

- The shared date and time picker uses English month, weekday and control labels with a 24-hour clock. The shared form validator displays English messages beneath invalid controls and focuses the first issue on submission.
- The schedule timeline keeps each activity's duration proportional to the time scale and gives short activities a readable card. Adjacent cards stack when their labels need more room. Room filters, zoom and the activity editor continue to use the saved schedule.
- Shared spacing, typography, forms and navigation were refined across account access and the event workspace. Event creation now uses a compact stepper and a summary of the current draft. Event Creator, Schedule Planner, Incident Resolver and Scenario Simulator have a consistent AI treatment.
- ImageGen illustrations: `frontend/public/imagery/operations.jpg` shows an event producer with a tablet overlooking a blue-lit auditorium, `frontend/public/imagery/venue.jpg` shows an empty oak and teal conference hall, and `frontend/public/imagery/team.jpg` shows two event specialists reviewing a tablet backstage. The photo briefs called for realistic editorial lighting without overlaid text. The interface labels the images as illustrations.
- The production TypeScript/Vite build, five frontend unit tests and six Chromium Playwright checks passed. Two duplicate desktop journeys were skipped on the tablet project. The browser checks covered Hebrew browser locale, inline errors, keyboard calendar navigation, short activities and the responsive overview, plus the existing schedule-to-incident-to-simulation journey with the test-only mock provider.
