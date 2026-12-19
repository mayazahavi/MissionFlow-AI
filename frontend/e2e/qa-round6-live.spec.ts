import { expect, test as base, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import { manager, seed } from "./qa-event-fixtures";
import type { AuditEvent, EventSnapshot, Hypothesis, Incident, Proposal, SimulationResult } from "../src/lib/types";

const mode = process.env.MISSIONFLOW_E2E_PROVIDER_MODE ?? "controlled";
const hosted = process.env.MISSIONFLOW_E2E_ROUND7 === "1";
const test = base.extend({
  request: async ({ request, playwright }, use) => {
    if (!hosted) {
      await use(request);
      return;
    }
    const context = await playwright.request.newContext({ baseURL: process.env.MISSIONFLOW_E2E_HOSTED_API });
    try {
      await use(context);
    } finally {
      await context.dispose();
    }
  },
});
test.skip(process.env.MISSIONFLOW_E2E_ROUND6 !== "1" && !hosted, "Requires the isolated Round 6 or approved hosted Round 7 harness.");
test.describe.configure({ timeout: 160_000 });

type Headers = Record<string, string>;
const at = (time: string) => `2027-05-20T${time}:00+03:00`;
const iso = (time: string | null | undefined) => Date.parse(time ?? "");
const staffing = [{ kind: "STAFF", role: "AV technician", units: 1 },
  { kind: "EQUIPMENT", capability: "Portable Projector", units: 1 }];

async function read<T>(request: APIRequestContext, path: string, headers: Headers): Promise<T> {
  const response = await request.get(`/api/v1${path}`, { headers });
  expect(response.status()).toBe(200);
  return response.json();
}

async function state(request: APIRequestContext, path: string, headers: Headers) {
  return {
    snapshot: await read<EventSnapshot>(request, `${path}/snapshot`, headers),
    audit: await read<AuditEvent[]>(request, `${path}/history`, headers),
  };
}

async function post<T>(page: Page, match: RegExp, button: string, info: TestInfo): Promise<T> {
  const pending = page.waitForResponse(response => response.request().method() === "POST"
    && match.test(new URL(response.url()).pathname), { timeout: 100_000 });
  await page.getByRole("button", { name: button, exact: true }).click();
  const response = await pending;
  await info.attach(`request-${button}`, { body: JSON.stringify({
    status: response.status(), requestId: response.headers()["x-request-id"], retryAfter: response.headers()["retry-after"],
  }), contentType: "application/json" });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function explanation(page: Page, language: "he" | "en") {
  const prose = page.locator(".review-explanation p").first();
  await expect(prose).toBeVisible();
  await expect(prose).toHaveAttribute("lang", language);
  await expect.poll(() => prose.evaluate(element => getComputedStyle(element).direction)).toBe(language === "he" ? "rtl" : "ltr");
  const rendered = await prose.innerText();
  expect(rendered).toMatch(language === "he" ? /[א-ת]{2,}.*[א-ת]{2,}/s : /[A-Za-z]{2,}.*[A-Za-z]{2,}/s);
  if (language === "en") expect(rendered).not.toMatch(/[א-ת]{2,}/);
  expect(rendered).not.toMatch(/\b(?:room_id|starts_at|ends_at|[a-f\d]{8}-[a-f\d-]{27})\b/i);
}

async function operations(request: APIRequestContext, headers: Headers, scheduled: boolean) {
  const rooms = [
    { code: "ROOM-A", name: "Room A", kind: "ROOM", capacity: 100, capabilities: ["projector", "Wi-Fi"] },
    { code: "ROOM-B", name: "Room B", kind: "ROOM", capacity: 80, capabilities: ["projector", "Wi-Fi"] },
  ];
  const resources = [...rooms, ...["AV-A", "AV-B"].map(code => ({
    code, name: code, kind: "STAFF", metadata: { roles: ["AV technician"] },
  })), { code: "COORD", name: "Coordinator", kind: "STAFF" },
  { code: "PROJ", name: "Portable Projector", kind: "EQUIPMENT", quantity: 2, capabilities: ["Portable Projector"] }];
  const created = await request.post("/api/v1/events", { headers, data: {
    name: hosted ? "QA7 Hosted Operations" : "QA6 Operations", starts_at: at("09:00"), ends_at: at("17:00"), timezone: "Asia/Jerusalem", resources,
    activities: ["Alpha", "Beta", "Gamma"].map((title, index) => ({
      title, code: title.toUpperCase(), duration_minutes: index === 2 ? 30 : 60,
      expected_attendance: index === 2 ? 40 : 50, resource_requirements: index === 2 ? [] : staffing,
    })),
    planning_rules: { dependencies: [{ predecessor_id: "ALPHA", successor_id: "GAMMA", minimum_gap_minutes: 15 }] },
  } });
  expect(created.status(), await created.text()).toBe(201);
  const root = `/events/${(await created.json()).id}`;
  if (!scheduled && !hosted) return root;
  const baseline = await read<EventSnapshot>(request, `${root}/snapshot`, headers);
  const find = (code: string) => baseline.resources.find(item => item.code === code)!.id;
  if (!scheduled) {
    if (hosted) {
      const gamma = baseline.activities.find(item => item.title === "Gamma")!;
      const locked = await request.patch(`/api/v1${root}/activities/${gamma.id}`, {
        headers: { ...headers, "If-Match": String(baseline.event.version) },
        data: { room_id: find("ROOM-A"), starts_at: at("11:15"), ends_at: at("11:45"), locked: true },
      });
      expect(locked.status()).toBe(200);
    }
    return root;
  }
  for (const [index, slot] of [["Alpha", "A", "10:00", "11:00"], ["Beta", "B", "10:00", "11:00"], ["Gamma", "A", "11:15", "11:45"]].entries()) {
    const [title, room, starts, ends] = slot;
    const id = baseline.activities.find(item => item.title === title)!.id;
    const res = await request.patch(`/api/v1${root}/activities/${id}`, {
      headers: { ...headers, "If-Match": String(baseline.event.version + index) }, data: {
        room_id: find(`ROOM-${room}`), starts_at: at(starts), ends_at: at(ends),
        assignments: title === "Gamma" ? [] : [
          { resource_id: find(index === 0 ? "AV-A" : "AV-B"), role: "AV technician", units: 1 },
          { resource_id: find("PROJ"), required_capability: "Portable Projector", units: 1 },
        ],
      },
    });
    expect(res.status(), await res.text()).toBe(200);
  }
  expect((await read<EventSnapshot>(request, `${root}/snapshot`, headers)).validation.feasible).toBe(true);
  return root;
}

test("Q6-B fixture preflight without Gemini", async ({ page, request }) => {
  test.skip(mode !== "controlled", "Fixture preflight cannot use a real provider.");
  const headers = await manager(page, request, "qa6-fixture-preflight");
  const empty = await operations(request, headers, false);
  const { snapshot } = await state(request, empty, headers);
  expect(snapshot.activities).toHaveLength(3);
  expect(snapshot.activities.every(row => !row.starts_at && !row.room_id)).toBe(true);
  const placed = await operations(request, headers, true);
  const actual = await state(request, placed, headers);
  expect(actual.snapshot.validation.feasible).toBe(true);
  expect(actual.snapshot.event.version).toBe(4);
});

test("R6-021A real Gemini creates a reviewed workshop", async ({ page, request }, info) => {
  test.skip(mode !== "gemini", "Requires real Gemini.");
  const headers = await manager(page, request, "qa6-gemini-a");
  await page.goto("/events/new");
  await page.getByRole("button", { name: /Create with AI/ }).click();
  const eventName = hosted ? "QA7 Gemini Workshop" : "QA6 Gemini Workshop";
  const additional = hosted ? " One staff member Alex, role AV technician, available 09:30–16:30 that day. Equipment Portable Projector, quantity 2, available 09:30–16:30. The workshop requires one AV technician and one Portable Projector unit." : "";
  await page.getByLabel("Event brief").fill(`Create an event called ${eventName} on May 20, 2027, 09:00–17:00 in Tel Aviv, Asia/Jerusalem. One room Main Hall, 100 seats with projector. One activity Technical Workshop, 60 minutes, 50 attendees, projector required.${additional} Answer in Hebrew.`);
  const result = await post<{ draft: {
    response_preference: { language: string }; timezone: string; clarification_questions: string[];
    activities: { title: string; duration_minutes: number; attendance: number }[];
    resource_placeholders: { kind: string; name: string; capacity: number; capabilities: string[]; roles: string[]; quantity: number; availability: { start: string; end: string }[] }[];
  } }>(page, /event-drafts\/interpret$/, "Generate event draft", info);
  expect(result.draft.timezone).toBe("Asia/Jerusalem");
  expect(result.draft.response_preference.language).toBe("he");
  if (result.draft.clarification_questions.length) {
    expect(result.draft.clarification_questions.every(question => /[א-ת]/.test(question))).toBe(true);
  }
  expect(result.draft.activities).toEqual([expect.objectContaining({
    title: "Technical Workshop", duration_minutes: 60, attendance: 50,
  })]);
  const rooms = result.draft.resource_placeholders.filter(row => row.kind === "ROOM");
  expect(rooms).toEqual([expect.objectContaining({
    kind: "ROOM", name: "Main Hall", capacity: 100,
  })]);
  expect(rooms[0].capabilities.join(" ")).toMatch(/projector/i);
  if (hosted) {
    expect(result.draft.resource_placeholders).toHaveLength(3);
    expect(result.draft.resource_placeholders.find(row => row.kind === "STAFF")).toMatchObject({ name: "Alex", roles: expect.arrayContaining(["AV technician"]) });
    expect(result.draft.resource_placeholders.find(row => row.kind === "EQUIPMENT")).toMatchObject({ name: "Portable Projector", quantity: 2 });
  } else expect(result.draft.resource_placeholders).toHaveLength(1);
  expect(await read(request, "/events", headers)).toEqual([]);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  if (hosted) await page.getByRole("button", { name: "Confirm all on this step" }).click();
  for (let step = 0; step < 2; step++) await page.getByRole("button", { name: "Continue", exact: true }).click();
  const { id } = await post<{ id: string }>(page, /\/api\/v1\/events$/, "Create draft", info);
  await page.reload();
  const { snapshot } = await state(request, `/events/${id}`, headers);
  expect(snapshot.event.name).toBe(eventName);
  expect([iso(snapshot.event.starts_at), iso(snapshot.event.ends_at)]).toEqual([iso(at("09:00")), iso(at("17:00"))]);
  expect(snapshot.resources).toHaveLength(hosted ? 3 : 1);
  expect(snapshot.activities[0]).toMatchObject({ expected_attendance: 50, duration_minutes: 60 });
  if (hosted) {
    const staff = snapshot.resources.find(row => row.kind === "STAFF")!;
    const equipment = snapshot.resources.find(row => row.kind === "EQUIPMENT")!;
    expect(staff.metadata_json.roles).toContain("AV technician");
    expect(equipment.quantity).toBe(2);
    for (const resource of [staff, equipment]) {
      expect(resource.availability).toHaveLength(1);
      expect([iso(resource.availability[0].start), iso(resource.availability[0].end)]).toEqual([iso(at("09:30")), iso(at("16:30"))]);
    }
    expect(snapshot.activities[0].resource_requirements).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "STAFF", role: "AV technician", units: 1 }),
      expect.objectContaining({ kind: "EQUIPMENT", capability: "Portable Projector", units: 1 }),
    ]));
  }
});

for (const provider of ["gemini", "controlled"] as const) {
test(`R6-021B ${provider} plans the exact local slots before approval`, async ({ page, request }, info) => {
  test.skip(mode !== provider, `Requires ${provider} provider mode.`);
  const headers = await manager(page, request, `qa6-${provider}-b`);
  const root = await operations(request, headers, false);
  const before = await state(request, root, headers);
  if (hosted) {
    const foreignPassword = "QA7ForeignManager123!";
    const foreignAccount = await request.post("/api/v1/auth/register", { data: {
      full_name: "QA7 Foreign AI Reviewer", email: `qa7-foreign-ai-${crypto.randomUUID()}@example.com`,
      password: foreignPassword, password_confirmation: foreignPassword,
    } });
    expect(foreignAccount.status()).toBe(201);
    const foreign = { Authorization: `Bearer ${(await foreignAccount.json()).access_token}` };
    const denied = await request.post(`/api/v1${root}/schedule/plan`, {
      headers: { ...foreign, "If-Match": String(before.snapshot.event.version) }, data: { text: "Plan this synthetic event" },
    });
    expect(denied.status()).toBe(404);
    expect(await state(request, root, headers)).toEqual(before);
    expect(await read(request, "/events", foreign)).toEqual([]);
    await info.attach("foreign-ai-denied", { contentType: "application/json", body: JSON.stringify({ status: denied.status(), requestId: denied.headers()["x-request-id"] }) });
  }
  await page.goto(`${root}/schedule`);
  await page.getByRole("button", { name: "AI Planner", exact: true }).click();
  await page.getByLabel("Scheduling preferences").fill("Schedule Alpha in Room A and Beta in Room B from 10:00 to 11:00 on May 20, 2027 in the event time zone. Keep Gamma in Room A from 11:15 to 11:45. Preserve the AV and projector requirements and the 15-minute Alpha-to-Gamma gap. Explain in English.");
  const result = await post<{ proposals: Proposal[]; status: string }>(page, /schedule\/plan$/, "Generate preview", info);
  expect(result.status, JSON.stringify(result)).toBe("FEASIBLE");
  const proposal = result.proposals[0];
  expect(proposal.validation.feasible).toBe(true);
  for (const [title, room, start, end] of [["Alpha", "Room A", "10:00", "11:00"], ["Beta", "Room B", "10:00", "11:00"], ["Gamma", "Room A", "11:15", "11:45"]]) {
    const activity = before.snapshot.activities.find(row => row.title === title)!;
    const change = proposal.changes.find(row => row.activity_id === activity.id) ?? (hosted && title === "Gamma" ? activity : undefined);
    expect(change).toBeDefined();
    if (!change) throw new Error("Expected a verified placement.");
    expect(change.room_id).toBe(before.snapshot.resources.find(row => row.name === room)?.id);
    expect([iso(change.starts_at), iso(change.ends_at)]).toEqual([iso(at(start)), iso(at(end))]);
    const assignedKinds = change.assignments?.map(assignment => {
      expect(assignment.units).toBe(1);
      return before.snapshot.resources.find(row => row.id === assignment.resource_id)?.kind;
    }).sort() ?? [];
    expect(assignedKinds).toEqual(title === "Gamma" ? [] : ["EQUIPMENT", "STAFF"]);
  }
  await explanation(page, "en");
  expect(await state(request, root, headers)).toEqual(before);
  await post(page, /schedule-proposals\/[^/]+\/approve$/, "Apply schedule", info);
  const after = await state(request, root, headers);
  expect(after.snapshot.validation.feasible).toBe(true);
  expect(after.snapshot.event.version).toBe(before.snapshot.event.version + 1);
  expect(after.audit).toHaveLength(before.audit.length + 1);
  if (hosted) {
    const original = before.snapshot.activities.find(row => row.title === "Gamma")!;
    expect(original.locked).toBe(true);
    expect(after.snapshot.activities.find(row => row.id === original.id)).toEqual(original);
  }
});
}

for (const provider of ["gemini", "controlled"] as const) {
test(`R6-021C ${provider} recovers Alpha with the Hebrew local bound`, async ({ page, request }, info) => {
  test.skip(mode !== provider, `Requires ${provider} provider mode.`);
  const headers = await manager(page, request, `qa6-${provider}-c`);
  const root = await operations(request, headers, true);
  const before = await state(request, root, headers);
  await page.goto(`${root}/incidents/report`);
  await page.getByLabel("What happened?").fill("המרצה של Alpha מתעכב. Alpha לא יכולה להתחיל לפני 11:30 בשעון המקומי של האירוע. שמור על משכי הפעילויות, דרישות הציוד והצוות והמרווח של 15 דקות בין Alpha ל-Gamma. אל תבטל פעילויות. השב בעברית.");
  await page.getByRole("button", { name: "Save and review", exact: true }).click();
  await post(page, /incidents\/[^/]+\/(interpret|analyze)$/, "Analyze report", info);
  const [incident] = await read<Incident[]>(request, `${root}/incidents`, headers);
  const alpha = before.snapshot.activities.find(row => row.title === "Alpha")!;
  const gamma = before.snapshot.activities.find(row => row.title === "Gamma")!;
  expect(new URL(page.url()).pathname).toContain(incident.id);
  expect(incident.status).toBe("REVIEW_REQUIRED");
  expect(incident.interpretation?.planning_rules?.constraints?.some(rule =>
    rule.activity_id === alpha.id && iso(rule.earliest_start) === iso("2027-05-20T08:30:00Z"))).toBe(true);
  const delayInput = page.getByLabel("Delay in minutes (optional)");
  await expect(delayInput).toHaveAttribute("aria-describedby", "incident-arrival-bound");
  await expect(page.locator("#incident-arrival-bound")).toContainText("11:30");
  await post(page, /incidents\/[^/]+\/confirm$/, "Confirm facts", info);
  const { proposals } = await post<{ proposals: Proposal[] }>(page, /incidents\/[^/]+\/generate$/, "Find recovery plans", info);
  expect(proposals.length).toBeGreaterThan(0);
  for (const proposal of proposals) {
    const placement = proposal.changes.find(row => row.activity_id === alpha.id)!;
    const following = proposal.changes.find(row => row.activity_id === gamma.id);
    expect(proposal.validation.feasible).toBe(true);
    expect(iso(placement.starts_at)).toBeGreaterThanOrEqual(iso("2027-05-20T08:30:00Z"));
    expect(iso(placement.ends_at) - iso(placement.starts_at)).toBe(60 * 60_000);
    expect(iso(following?.starts_at ?? gamma.starts_at) - iso(placement.ends_at)).toBeGreaterThanOrEqual(15 * 60_000);
  }
  await explanation(page, "he");
  expect(await state(request, root, headers)).toEqual(before);
  await page.getByRole("button", { name: "Review and approve" }).click();
  await post(page, /proposals\/[^/]+\/approve$/, "Approve changes", info);
  const after = await state(request, root, headers);
  expect(after.snapshot.validation.feasible).toBe(true);
  expect(after.snapshot.event.version).toBe(before.snapshot.event.version + 1);
  expect(after.audit).toHaveLength(before.audit.length + 1);
  expect(after.snapshot.planning_rules?.constraints?.some(rule =>
    rule.activity_id === alpha.id && iso(rule.earliest_start) >= iso("2027-05-20T08:30:00Z"))).toBe(true);
  if (hosted) {
    const repeated = await request.post(`/api/v1/proposals/${proposals[0].id}/approve`, {
      headers, data: { base_version: proposals[0].base_version },
    });
    expect([409, 422]).toContain(repeated.status());
    expect(await state(request, root, headers)).toEqual(after);
  }
});
}

test("R6-021D real Gemini models partial projector capacity without an active change", async ({ page, request }, info) => {
  test.skip(mode !== "gemini", "Requires real Gemini.");
  const headers = await manager(page, request, "qa6-gemini-d");
  const { root } = await seed(request, headers, "F2");
  const before = await state(request, root, headers);
  await page.goto(`${root}/simulations`);
  await page.getByLabel("What would you like to simulate?").fill("One of the two Portable Projector units is unavailable on April 15, 2027, from 10:30 to 13:00 in the event time zone. The other unit remains available. Preserve all durations and resource requirements; allow rescheduling and do not cancel activities. Answer in Hebrew.");
  const { hypothesis } = await post<{ hypothesis: Hypothesis }>(page, /simulate\/interpret$/, "Review AI hypothesis", info);
  const projector = before.snapshot.resources.find(item => item.name === "Portable Projector")!;
  const start = iso("2027-04-15T07:30:00Z");
  const end = iso("2027-04-15T10:00:00Z");
  expect(hypothesis.unavailability).toHaveLength(1);
  const outage = hypothesis.unavailability[0];
  expect(outage).toMatchObject({ resource_id: projector.id, unavailable_quantity: 1 });
  expect([iso(outage.starts_at), iso(outage.ends_at)]).toEqual([start, end]);
  expect(hypothesis.planning_rules?.constraints?.some(rule => rule.preserve) ?? false).toBe(false);
  const result = await post<SimulationResult>(page, /simulate$/, "Run simulation", info);
  expect(result.effective_capacity?.[projector.id].map(segment => segment[2])).toEqual([2, 1, 2]);
  expect(result.search_status).toBe("FEASIBLE");
  expect(result.active_plan_unchanged).toBe(true);
  const alternatives = result.alternatives ?? [];
  expect(alternatives.length).toBeGreaterThan(0);
  const fingerprints = new Set();
  for (const diff of alternatives) {
    const rows = before.snapshot.activities.map(activity => {
      const fields = diff.find(item => item.activity_id === activity.id)?.fields ?? {};
      return { ...activity, ...Object.fromEntries(Object.entries(fields).map(([field, item]) => [field, item.after])) };
    });
    fingerprints.add(JSON.stringify(rows.map(row => [row.id, row.room_id, row.starts_at, row.ends_at])));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(iso(row.ends_at) - iso(row.starts_at)).toBe(60 * 60_000);
      expect(row.assignments.map(assignment => [assignment.resource_id, assignment.units])).toEqual([[projector.id, 1]]);
    }
    const overlapStart = Math.max(...rows.map(row => iso(row.starts_at)));
    const overlapEnd = Math.min(...rows.map(row => iso(row.ends_at)));
    if (overlapStart < overlapEnd) {
      expect(rows[0].room_id).not.toBe(rows[1].room_id);
      expect(Math.max(start, overlapStart) < Math.min(end, overlapEnd)).toBe(false);
    }
  }
  expect(fingerprints.size).toBe(alternatives.length);
  await explanation(page, "he");
  await expect(page.getByRole("button", { name: /apply/i })).toHaveCount(0);
  await page.reload();
  expect(await state(request, root, headers)).toEqual(before);
});
