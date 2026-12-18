import { expect, test, type APIRequestContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { manager, seed } from "./qa-event-fixtures";
import type { EventSnapshot, Hypothesis, Incident, Proposal, SimulationResult } from "../src/lib/types";

const live = process.env.MISSIONFLOW_E2E_LIVE_AI === "1";
test.skip(process.env.MISSIONFLOW_E2E_ROUND5 !== "1", "Uses the isolated Round 5 browser suite.");
test.describe.configure({ timeout: 180_000 });

const date = "2027-05-20";
const at = (clock: string) => `${date}T${clock}:00+03:00`;
const workshop = "Create a technical workshop on 20 May 2027, from 09:00 to 17:00 in Tel Aviv, using Asia/Jerusalem. There are 80 attendees. Room A has a projector and Wi-Fi, but its capacity is not known yet. Opening lasts 60 minutes for 80 attendees. Ask me for any missing mandatory information.";
const schedule = "שבץ את Opening ב־20 במאי 2027 בשעות 10:00–11:00 בחדר Room A ואת Workshop בשעות 11:00–12:00 בחדר Room B. השעות והחדרים מחייבים. שמור על כל הדרישות, התלויות והזמינויות הקיימות.";
const outage = "One of the two Portable Projector units is unavailable on April 15, 2027, from 10:30 to 13:00. One unit remains working. Preserve durations and resource requirements; both activities may be rescheduled.";
const scenario = "What if one of the two Portable Projector units becomes unavailable on April 15, 2027, from 10:30 to 13:00? Both activities may be rescheduled; preserve their durations and equipment requirements.";
const hebrewScenario = "מה יקרה אם מקרן אחד מתוך שני מקרני Portable Projector לא יהיה זמין ב־15 באפריל 2027 בין 10:30 ל־13:00? מקרן אחד ימשיך לעבוד. אפשר לשנות את שעות וחדרי הפעילויות תוך שמירה על המשכים ודרישות הציוד. Please respond in English.";

async function post<T>(page: Page, target: RegExp, button: string, info: TestInfo): Promise<T> {
  const arriving = page.waitForResponse(response => target.test(new URL(response.url()).pathname) && response.request().method() === "POST", { timeout: 100_000 });
  await page.getByRole("button", { name: button, exact: true }).click();
  const response = await arriving;
  await info.attach(`request-${button}`, { contentType: "application/json", body: JSON.stringify({
    path: new URL(response.url()).pathname, status: response.status(), requestId: response.headers()["x-request-id"],
  }) });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json() as Promise<T>;
}

async function verifyProse(locator: Locator, language: "en" | "he", info: TestInfo) {
  await expect(locator).toHaveAttribute("lang", language);
  await expect(locator).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => locator.evaluate(node => getComputedStyle(node).direction)).toBe(language === "he" ? "rtl" : "ltr");
  const prose = await locator.innerText();
  const hebrewWords = prose.match(/[א-ת]{2,}/g)?.length ?? 0;
  const englishWords = prose.match(/[a-z]{2,}/gi)?.length ?? 0;
  expect(language === "he" ? hebrewWords : englishWords).toBeGreaterThanOrEqual(3);
  if (language === "en") expect(hebrewWords).toBe(0);
  expect(prose).not.toMatch(/\b(?:room_id|starts_at|ends_at|[a-f\d]{8}-[a-f\d-]{27})\b/i);
  await info.attach("visible-prose", { body: prose, contentType: "text/plain" });
}

async function read<T>(request: APIRequestContext, path: string, headers: Record<string, string>): Promise<T> {
  const response = await request.get(`/api/v1${path}`, { headers });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json() as Promise<T>;
}

async function state(request: APIRequestContext, root: string, headers: Record<string, string>) {
  return Promise.all(["snapshot", "history"].map(route => read(request, `${root}/${route}`, headers)));
}

function verifyEquipmentAlternatives(result: SimulationResult, baseline: EventSnapshot, hypothesis: Hypothesis) {
  const [window] = hypothesis.unavailability;
  const alternatives = result.alternatives ?? [];
  expect(result.search_status).toBe("FEASIBLE");
  expect(alternatives.length).toBeGreaterThan(0);
  expect(alternatives.length).toBeLessThanOrEqual(3);
  for (const diff of alternatives) {
    const activities = baseline.activities.map(activity => {
      const fields = diff.find(item => item.activity_id === activity.id)?.fields ?? {};
      return { ...activity, ...Object.fromEntries(Object.entries(fields).map(([key, item]) => [key, item.after])) };
    });
    const [left, right] = activities;
    for (const activity of activities) {
      const start = Date.parse(activity.starts_at!);
      const end = Date.parse(activity.ends_at!);
      expect(end - start).toBe(3_600_000);
      expect(start).toBeGreaterThanOrEqual(Date.parse(baseline.event.starts_at));
      expect(end).toBeLessThanOrEqual(Date.parse(baseline.event.ends_at));
      expect(baseline.resources.find(row => row.kind === "ROOM" && row.id === activity.room_id)?.capacity).toBeGreaterThanOrEqual(activity.expected_attendance);
      expect(activity.assignments.map(row => ({ id: row.resource_id, units: row.units })))
        .toEqual([{ id: window.resource_id, units: 1 }]);
    }
    const overlapStart = Math.max(Date.parse(left.starts_at!), Date.parse(right.starts_at!));
    const overlapEnd = Math.min(Date.parse(left.ends_at!), Date.parse(right.ends_at!));
    if (overlapStart < overlapEnd) {
      expect(left.room_id).not.toBe(right.room_id);
      expect(overlapStart < Date.parse(window.ends_at) && Date.parse(window.starts_at) < overlapEnd).toBe(false);
    }
  }
}

async function unscheduled(request: APIRequestContext, headers: Record<string, string>) {
  const room = (name: string, code: string, capacity: number) => ({ name, code, kind: "ROOM", capacity });
  const staff = (name: string, code: string) => ({ name, code, kind: "STAFF", metadata: { roles: ["AV technician"] } });
  const resources = [room("Room A", "ROOM-A", 100), room("Room B", "ROOM-B", 60), staff("Technician A", "TECH-A"), staff("Technician B", "TECH-B"),
    { name: "Portable Projector", code: "PROJ", kind: "EQUIPMENT", quantity: 2, capabilities: ["Portable Projector"] }];
  const activities = ["Opening", "Workshop"].map((title, index) => ({ title, code: `QA5-${index}`, duration_minutes: 60,
    expected_attendance: index === 0 ? 80 : 50, resource_requirements: [
      { kind: "STAFF", role: "AV technician", units: 1 },
      { kind: "EQUIPMENT", capability: "Portable Projector", units: 1 },
    ] }));
  const response = await request.post("/api/v1/events", { headers, data: {
    name: "Round 5 Technical Workshop", venue: { name: "Tel Aviv" }, timezone: "Asia/Jerusalem",
    starts_at: at("09:00"), ends_at: at("17:00"), resources, activities, planning_rules: { dependencies: [
      { predecessor_id: "QA5-0", successor_id: "QA5-1", minimum_gap_minutes: 0 },
    ] },
  } });
  expect(response.status(), await response.text()).toBe(201);
  return `/events/${(await response.json()).id}`;
}

type DraftResult = { id: string; version: number; draft: {
  response_preference: { language: string; explicit: boolean }; clarification_questions: string[];
  activities: { title: string; duration_minutes: number }[]; resource_placeholders: { name: string; capacity: number | null }[];
} };

test.describe("Real Gemini", () => {
test.skip(!live, "Requires the isolated live Gemini provider.");
for (const id of ["01", "02"]) test(`LIVE-R5-${id} Gemini event setup and clarification`, async ({ page, request }, info) => {
  const headers = await manager(page, request, `qa5-live-${id}`);
  await page.goto("/events/new");
  await page.getByRole("button", { name: /Create with AI/ }).click();
  await page.getByLabel("Event brief").fill(workshop + (id === "02" ? " Respond in Hebrew." : ""));
  const first = await post<DraftResult>(page, /event-drafts\/interpret$/, "Generate event draft", info);
  const language = id === "02" ? "he" : "en";
  expect(first.draft.resource_placeholders.find(row => row.name === "Room A")?.capacity).toBeNull();
  await verifyProse(page.locator(".wizard-questions [dir=auto]").filter({ hasText: /capacity|seat|מקומות|קיבולת/i }).first(), language, info);
  await page.screenshot({ path: info.outputPath("draft-clarification.png") });
  await page.getByLabel("Clarification answers").fill("Room A has 100 seats and is available from 09:00 to 17:00. There are no staff or equipment requirements.");
  let final = await post<DraftResult>(page, /event-drafts\/[^/]+\/clarify$/, "Update AI draft", info);
  expect(final.id).toBe(first.id);
  expect(final.draft.response_preference.language).toBe(language);
  if (id === "02") {
    await page.getByLabel("Clarification answers").fill("Please respond in English from now on. The venue is in Tel Aviv; keep the confirmed activities, rooms and availability.");
    final = await post<DraftResult>(page, /event-drafts\/[^/]+\/clarify$/, "Update AI draft", info);
    expect(final.id).toBe(first.id);
    expect(final.draft.response_preference).toEqual({ language: "en", explicit: true });
  }
  expect(final.draft.resource_placeholders.find(row => row.name === "Room A")?.capacity).toBe(100);
  expect(final.draft.activities).toEqual([expect.objectContaining({ title: "Opening", duration_minutes: 60 })]);
  expect(await read(request, "/events", headers)).toEqual([]);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  for (let step = 0; step < 3; step++) await page.getByRole("button", { name: "Continue", exact: true }).click();
  await post(page, /\/api\/v1\/events$/, "Create draft", info);
  await expect(page).toHaveURL(/\/events\/[^/]+\/(overview|schedule)$/);
  await page.reload();
  expect(await read<unknown[]>(request, "/events", headers)).toHaveLength(1);
});
});

test.describe("Controlled language policy", () => {
  test.skip(live, "Uses the explicit test provider.");

  const cases = [
    { id: "A", language: "en", report: outage, simulation: scenario, setup: "Create Q5 Language Workshop. Ask about missing seating capacity.", plan: "Place the two activities using the existing rooms and requirements." },
    { id: "B", language: "he", report: hebrewScenario.split(" Please")[0], simulation: hebrewScenario.split(" Please")[0],
      setup: "צור אירוע בשם Q5 Language Workshop. שאל על קיבולת החדר אם חסרים פרטים ואל תמציא מידע.", plan: "שבץ את שתי הפעילויות בשעות האפשריות תוך שמירה על כל הדרישות והמשאבים." },
    { id: "C", language: "he", report: `${outage} Respond in Hebrew.`, simulation: `${scenario} Respond in Hebrew.`,
      setup: "Create Q5 Language Workshop. Ask about missing seating capacity. Respond in Hebrew.", plan: "Place the two activities using the existing rooms and requirements. Respond in Hebrew." },
    { id: "D", language: "en", report: hebrewScenario, simulation: hebrewScenario,
      setup: "צור אירוע בשם Q5 Language Workshop. שאל על קיבולת החדר אם חסרים פרטים. Please respond in English.",
      plan: "שבץ את שתי הפעילויות בשעות האפשריות תוך שמירה על כל הדרישות והמשאבים. Please respond in English." },
  ] as const;

  for (const item of cases) {
    test(`R5-015${item.id}-W1 event setup question language and facts`, async ({ page, request }, info) => {
      const headers = await manager(page, request, `qa5-language-w1-${item.id}`);
      await page.goto("/events/new");
      await page.getByRole("button", { name: /Create with AI/ }).click();
      await page.getByLabel("Event brief").fill(item.setup);
      const prepared = await post<DraftResult>(page, /event-drafts\/interpret$/, "Generate event draft", info);
      expect(prepared.draft.response_preference.language).toBe(item.language);
      expect(prepared.draft.resource_placeholders[0]).toEqual(expect.objectContaining({ name: "Room A", capacity: null }));
      await verifyProse(page.locator(".wizard-questions [dir=auto]").first(), item.language, info);
      expect(await read(request, "/events", headers)).toEqual([]);
    });

    test(`R5-015${item.id}-W2 planning preview language and draft isolation`, async ({ page, request }, info) => {
      const headers = await manager(page, request, `qa5-language-w2-${item.id}`);
      const root = await unscheduled(request, headers);
      const before = await state(request, root, headers);
      await page.goto(`${root}/schedule`);
      await page.getByRole("button", { name: "AI Planner", exact: true }).click();
      await page.getByLabel("Scheduling preferences").fill(item.plan);
      const result = await post<{ proposals: Proposal[]; status: string }>(page, /schedule\/plan$/, "Generate preview", info);
      expect(result.proposals[0].validation.feasible).toBe(true);
      expect(result.proposals[0].changes).toHaveLength(2);
      await verifyProse(page.locator(".review-explanation p"), item.language, info);
      expect(await state(request, root, headers)).toEqual(before);
    });

    test(`R5-015${item.id}-W3 recovery narrative language and grounded projector count`, async ({ page, request }, info) => {
      const headers = await manager(page, request, `qa5-language-w3-${item.id}`);
      const { root, at } = await seed(request, headers, "F2");
      const before = await state(request, root, headers);
      await page.goto(`${root}/incidents/report`);
      await page.getByLabel("What happened?").fill(item.report);
      await page.getByRole("button", { name: "Save and review" }).click();
      const { incident } = await post<{ incident: Incident }>(page, /incidents\/[^/]+\/(interpret|analyze)$/, "Analyze report", info);
      expect(incident.interpretation?.unavailability).toEqual(expect.objectContaining({ unavailable_quantity: 1 }));
      expect(Date.parse(incident.interpretation!.unavailability!.starts_at)).toBe(Date.parse(at("10:30")));
      expect(incident.interpretation?.preserve_activity_ids).toEqual([]);
      await post(page, /incidents\/[^/]+\/confirm$/, "Confirm facts", info);
      const { proposals } = await post<{ proposals: Proposal[] }>(page, /incidents\/[^/]+\/generate$/, "Find recovery plans", info);
      expect(proposals[0].validation.feasible).toBe(true);
      await verifyProse(page.locator(".review-explanation p"), item.language, info);
      expect(await state(request, root, headers)).toEqual(before);
    });

    test(`R5-015${item.id}-W4 simulation language, capacity and isolation`, async ({ page, request }, info) => {
      const headers = await manager(page, request, `qa5-language-w4-${item.id}`);
      const { root, baseline } = await seed(request, headers, "F2");
      const before = await state(request, root, headers);
      await page.goto(`${root}/simulations`);
      await page.getByLabel("What would you like to simulate?").fill(item.simulation);
      const { hypothesis } = await post<{ hypothesis: Hypothesis }>(page, /simulate\/interpret$/, "Review AI hypothesis", info);
      expect(hypothesis.unavailability[0].unavailable_quantity).toBe(1);
      const result = await post<SimulationResult>(page, /simulate$/, "Run simulation", info);
      verifyEquipmentAlternatives(result, baseline, hypothesis);
      const projector = baseline.resources.find(row => row.name === "Portable Projector")!;
      expect(result.effective_capacity?.[projector.id].map(segment => segment[2])).toEqual([2, 1, 2]);
      await verifyProse(page.locator(".review-explanation p"), item.language, info);
      expect(await state(request, root, headers)).toEqual(before);
    });
  }

  test("R5-004C/015E/F/G a mixed draft preserves facts through a language switch and can be cancelled", async ({ page, request }, info) => {
    const headers = await manager(page, request, "qa5-language-switch");
    await page.goto("/events/new");
    await page.getByRole("button", { name: /Create with AI/ }).click();
    await page.getByLabel("Event brief").fill("Q5 Language Workshop · סדנה");
    const first = await post<DraftResult>(page, /event-drafts\/interpret$/, "Generate event draft", info);
    await verifyProse(page.locator(".wizard-questions [dir=auto]").first(), "en", info);
    await page.getByLabel("Clarification answers").fill("Respond in Hebrew. The capacity is still unknown.");
    const switched = await post<DraftResult>(page, /event-drafts\/[^/]+\/clarify$/, "Update AI draft", info);
    expect(switched.id).toBe(first.id);
    expect(switched.draft.response_preference).toEqual({ language: "he", explicit: true });
    await verifyProse(page.locator(".wizard-questions [dir=auto]").first(), "he", info);
    await page.getByLabel("Clarification answers").fill("Room A has 100 seats.");
    const answered = await post<DraftResult>(page, /event-drafts\/[^/]+\/clarify$/, "Update AI draft", info);
    expect(answered.id).toBe(first.id);
    expect(answered.draft.response_preference).toEqual(switched.draft.response_preference);
    expect(answered.draft.activities).toEqual(first.draft.activities);
    expect(answered.draft.resource_placeholders[0]).toEqual(expect.objectContaining({ name: "Room A", capacity: 100 }));
    expect(await read(request, "/events", headers)).toEqual([]);
    await page.getByRole("link", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Your first event starts here" })).toBeVisible();
    expect(await read(request, "/events", headers)).toEqual([]);
  });

  test("R5-015H/018C narration retry keeps Hebrew and never reruns the solver", async ({ page, request }, info) => {
    const headers = await manager(page, request, "qa5-narration-retry");
    const { root, baseline } = await seed(request, headers, "F2");
    const prepared = await request.patch(`/api/v1${root}`, {
      headers: { ...headers, "If-Match": String(baseline.event.version) }, data: { name: "Round 4 Narration Recovery" },
    });
    expect(prepared.ok(), await prepared.text()).toBe(true);
    const before = await state(request, root, headers);
    let runs = 0;
    page.on("request", row => { if (row.method() === "POST" && row.url().endsWith("/simulate")) runs++; });
    await page.goto(`${root}/simulations`);
    await page.getByLabel("What would you like to simulate?").fill(`${scenario} Respond in Hebrew.`);
    const { hypothesis } = await post<{ hypothesis: Hypothesis }>(page, /simulate\/interpret$/, "Review AI hypothesis", info);
    const result = await post<SimulationResult>(page, /simulate$/, "Run simulation", info);
    expect(result.narration_error).toBe("AI_TIMEOUT");
    expect(result.explanation).toBeNull();
    verifyEquipmentAlternatives(result, baseline, hypothesis);
    await expect(page.getByText(/The AI explanation is unavailable/)).toBeVisible();
    await post(page, /simulate\/narrate$/, "Retry AI explanation", info);
    await verifyProse(page.locator(".review-explanation p"), "he", info);
    expect(runs).toBe(1);
    expect(await state(request, root, headers)).toEqual(before);
  });

  test("R5-018C W1 and W2 retain input through recoverable provider errors", async ({ page, request }, info) => {
    const headers = await manager(page, request, "qa5-w1-w2-provider-failures");
    await page.goto("/events/new");
    await page.getByRole("button", { name: /Create with AI/ }).click();
    const brief = "Create Q5 Language Workshop. Respond in Hebrew.";
    await page.getByLabel("Event brief").fill(brief);
    await page.route("**/api/v1/event-drafts/interpret", route => route.fulfill({
      status: 503, json: { detail: { code: "AI_PROVIDER_ERROR", message: "AI provider temporarily unavailable. Try again." } },
    }), { times: 1 });
    await page.getByRole("button", { name: "Generate event draft" }).click();
    await expect(page.getByText("AI provider temporarily unavailable. Try again.")).toBeVisible();
    await expect(page.getByLabel("Event brief")).toHaveValue(brief);
    await post(page, /event-drafts\/interpret$/, "Generate event draft", info);
    await verifyProse(page.locator(".wizard-questions [dir=auto]").first(), "he", info);
    expect(await read(request, "/events", headers)).toEqual([]);
    const root = await unscheduled(request, headers);
    const before = await state(request, root, headers);
    await page.goto(`${root}/schedule`);
    await page.getByRole("button", { name: "AI Planner", exact: true }).click();
    const preference = "Use the existing event resources to plan the schedule. Respond in Hebrew.";
    await page.getByLabel("Scheduling preferences").fill(preference);
    await page.route("**/schedule/plan", route => route.fulfill({
      status: 429, headers: { "Retry-After": "2" },
      json: { detail: { code: "AI_RATE_LIMIT", message: "AI rate limit reached." } },
    }), { times: 1 });
    await page.getByRole("button", { name: "Generate preview" }).click();
    await expect(page.getByText("AI rate limit reached. Suggested wait: 2 seconds.")).toBeVisible();
    await expect(page.getByLabel("Scheduling preferences")).toHaveValue(preference);
    await post(page, /schedule\/plan$/, "Generate preview", info);
    await verifyProse(page.locator(".review-explanation p"), "he", info);
    expect(await state(request, root, headers)).toEqual(before);
  });
});

test.describe("Real Gemini operational workflows", () => {
test.skip(!live, "Requires the isolated live Gemini provider.");
for (const id of ["03", "04"]) test(`LIVE-R5-${id} Gemini planning and verified narration`, async ({ page, request }, info) => {
  const headers = await manager(page, request, `qa5-live-${id}`);
  const root = await unscheduled(request, headers);
  const before = await state(request, root, headers);
  const baseline = before[0] as EventSnapshot;
  await page.goto(`${root}/schedule`);
  await page.getByRole("button", { name: "AI Planner", exact: true }).click();
  await page.getByLabel("Scheduling preferences").fill(schedule + (id === "04" ? " Please respond in English." : ""));
  const result = await post<{ proposals: Proposal[]; status: string }>(page, /schedule\/plan$/, "Generate preview", info);
  expect(result.status, JSON.stringify(result)).toBe("FEASIBLE");
  const proposal = result.proposals[0];
  expect(proposal.validation.feasible).toBe(true);
  for (const [title, room, start, end] of [["Opening", "Room A", "10:00", "11:00"], ["Workshop", "Room B", "11:00", "12:00"]]) {
    const activity = baseline.activities.find(item => item.title === title)!;
    const change = proposal.changes.find(item => item.activity_id === activity.id)!;
    expect(change.room_id).toBe(baseline.resources.find(item => item.name === room)?.id);
    expect([Date.parse(change.starts_at!), Date.parse(change.ends_at!)]).toEqual([Date.parse(at(start)), Date.parse(at(end))]);
    expect(change.assignments?.reduce((sum, item) => sum + item.units, 0)).toBe(2);
  }
  await verifyProse(page.locator(".review-explanation p"), id === "03" ? "he" : "en", info);
  await page.screenshot({ path: info.outputPath("schedule-preview.png") });
  expect(await state(request, root, headers)).toEqual(before);
  if (id === "03") {
    await post(page, /\/(?:schedule-)?proposals\/[^/]+\/approve$/, "Apply schedule", info);
    const after = await state(request, root, headers);
    expect((after[0] as EventSnapshot).event.version).toBe(baseline.event.version + 1);
    expect(after[1] as unknown[]).toHaveLength((before[1] as unknown[]).length + 1);
  } else {
    await page.getByRole("button", { name: "Discard preview", exact: true }).click();
    expect(await state(request, root, headers)).toEqual(before);
  }
});

for (const id of ["05", "06", "09"]) test(`LIVE-R5-${id} Gemini incident recovery and verified narration`, async ({ page, request }, info) => {
  const headers = await manager(page, request, `qa5-live-${id}`);
  const { root, baseline, snapshot, at } = await seed(request, headers, "F2");
  const before = await state(request, root, headers);
  await page.goto(`${root}/incidents/report`);
  await page.getByLabel("What happened?").fill(id === "05" ? "אחד הדוברים יאחר." : outage + (id === "06" ? " Respond in Hebrew." : ""));
  await page.getByRole("button", { name: "Save and review", exact: true }).click();
  await post(page, /\/incidents\/[^/]+\/(interpret|analyze)$/, "Analyze report", info);
  const incidentId = new URL(page.url()).pathname.split("/").at(-1)!;
  if (id === "05") {
    await verifyProse(page.locator("li[dir=auto]").filter({ hasText: /פעילות|דקות|דובר/ }).first(), "he", info);
    await expect(page.getByRole("button", { name: "Find recovery plans" })).toHaveCount(0);
    await page.getByLabel("Clarification answers").fill("הדובר של Product Demonstration A יאחר ב־30 דקות. הפעילות תתחיל לא לפני 11:30 ותישאר באורך 60 דקות. אפשר לשנות את השעות והחדרים של הפעילויות לפי הצורך.");
    await post(page, /\/incidents\/[^/]+\/clarify$/, "Analyze with updated details", info);
    await expect(page.getByLabel("Delay in minutes")).toHaveValue("30");
    await expect(page.getByLabel("Affected activity").locator("option:checked")).toHaveText("Product Demonstration A");
  }
  const [incident] = await read<Incident[]>(request, `${root}/incidents`, headers);
  expect(incident.id).toBe(incidentId);
  expect(incident.interpretation?.preserve_activity_ids).toEqual([]);
  if (id === "05") {
    const explicitLimits = (incident.interpretation?.planning_rules?.constraints ?? []).flatMap(rule => rule.earliest_start ? [Date.parse(rule.earliest_start)] : []);
    expect(explicitLimits).toEqual([Date.parse(at("11:30"))]);
  }
  if (id !== "05") expect(incident.interpretation?.unavailability?.unavailable_quantity).toBe(1);
  await post(page, /\/incidents\/[^/]+\/confirm$/, "Confirm facts", info);
  const generated = await post<{ proposals: Proposal[] }>(page, /\/incidents\/[^/]+\/generate$/, "Find recovery plans", info);
  expect(generated.proposals.length).toBeGreaterThan(0);
  for (const proposal of generated.proposals) {
    expect(proposal.validation.feasible).toBe(true);
    if (id === "05") {
      const affected = baseline.activities.find(item => item.title === "Product Demonstration A")!;
      expect(Date.parse(proposal.changes.find(change => change.activity_id === affected.id)?.starts_at ?? ""))
        .toBeGreaterThanOrEqual(Date.parse(at("11:30")));
    }
  }
  await verifyProse(page.locator(".review-explanation p"), id === "09" ? "en" : "he", info);
  await page.screenshot({ path: info.outputPath("incident-recovery.png") });
  expect(await state(request, root, headers)).toEqual(before);
  if (id === "05") {
    await page.getByRole("button", { name: "Review and approve" }).click();
    await post(page, /\/proposals\/[^/]+\/approve$/, "Approve changes", info);
    await page.reload();
    expect((await snapshot()).event.version).toBe(baseline.event.version + 1);
    expect(await read<unknown[]>(request, `${root}/history`, headers)).toHaveLength((before[1] as unknown[]).length + 1);
  }
});

for (const id of ["07", "08", "10"]) test(`LIVE-R5-${id} Gemini simulation extraction, isolated solver and narration`, async ({ page, request }, info) => {
  const headers = await manager(page, request, `qa5-live-${id}`);
  const { root, baseline, at } = await seed(request, headers, "F2");
  const before = await state(request, root, headers);
  const existing = await read(request, `${root}/incidents`, headers);
  await page.goto(`${root}/simulations`);
  await page.getByLabel("What would you like to simulate?").fill(id === "08" ? hebrewScenario : scenario + (id === "10" ? " Respond in Hebrew." : ""));
  const { hypothesis } = await post<{ hypothesis: Hypothesis }>(page, /simulate\/interpret$/, "Review AI hypothesis", info);
  expect(hypothesis.clarification_questions).toEqual([]);
  const [window] = hypothesis.unavailability;
  expect(hypothesis.unavailability).toHaveLength(1);
  expect(window.unavailable_quantity).toBe(1);
  expect([Date.parse(window.starts_at), Date.parse(window.ends_at)]).toEqual([Date.parse(at("10:30")), Date.parse(at("13:00"))]);
  expect((hypothesis.planning_rules?.constraints ?? []).filter(rule => rule.preserve)).toEqual([]);
  const result = await post<SimulationResult>(page, /simulate$/, "Run simulation", info);
  const projector = baseline.resources.find(row => row.name === "Portable Projector")!;
  expect(result.effective_capacity?.[projector.id].map(segment => segment[2])).toEqual([2, 1, 2]);
  verifyEquipmentAlternatives(result, baseline, hypothesis);
  expect(result.active_plan_unchanged).toBe(true);
  await verifyProse(page.locator(".review-explanation p"), id === "10" ? "he" : "en", info);
  await expect(page.getByRole("button", { name: /apply/i })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("simulation-result.png") });
  await page.getByRole("button", { name: "New scenario", exact: true }).click();
  await page.reload();
  expect(await state(request, root, headers)).toEqual(before);
  expect(await read(request, `${root}/incidents`, headers)).toEqual(existing);
});
});
