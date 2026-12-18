import { expect, test } from "@playwright/test";
import type { DraftSession } from "../src/lib/types";

import { manager, seed } from "./qa-event-fixtures";

test.skip(process.env.MISSIONFLOW_E2E_ROUND6 !== "1"
  || process.env.MISSIONFLOW_E2E_PROVIDER_MODE !== "controlled", "Requires the controlled Round 6 service.");

test("R6-016D the planner reports its search limit without presenting a proposal", async ({ page, request }) => {
  const headers = await manager(page, request, "qa6-planner-boundary");
  const created = await request.post("/api/v1/events", {
    headers, data: {
      name: "QA6 Schedule Capacity", timezone: "UTC",
      starts_at: "2027-05-20T09:00:00Z", ends_at: "2027-05-20T17:00:00Z",
      resources: [{ kind: "ROOM", code: "HALL", name: "Hall", capacity: 100 }],
      activities: Array.from({ length: 100 }, (_, index) => ({
        code: `WORK-${index}`, title: `Workshop ${index}`, duration_minutes: 20,
      })),
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const event = await created.json();
  const root = `/events/${event.id}`;
  const additional = await request.post(`/api/v1${root}/activities`, {
    headers: { ...headers, "If-Match": String(event.version) },
    data: { code: "WORK-100", title: "Additional workshop", duration_minutes: 20 },
  });
  expect(additional.status(), await additional.text()).toBe(201);
  const state = async () => Promise.all(
    ["snapshot", "history"].map(async part => {
      const response = await request.get(`/api/v1${root}/${part}`, { headers });
      expect(response.status()).toBe(200);
      return response.json();
    }),
  );
  const before = await state();
  expect(before[0].activities).toHaveLength(101);
  await page.goto(`${root}/schedule`);
  await page.getByRole("button", { name: "AI Planner", exact: true }).click();
  await page.getByLabel("Scheduling preferences").fill("Choose the times and rooms for the schedule.");
  const result = page.waitForResponse(response => response.url().endsWith("/schedule/plan"));
  await page.getByRole("button", { name: "Generate preview" }).click();
  const preview = await (await result).json();
  expect(preview.status).toBe("SEARCH_LIMIT");
  expect(preview.proposals).toEqual([]);
  await expect(page.getByText(preview.reason, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply schedule" })).toHaveCount(0);
  expect(await state()).toEqual(before);
});

test("R6-005B ordinary angle-bracket and apostrophe text round trips as text", async ({ page, request }) => {
  const markerRequests: string[] = [];
  page.on("request", outgoing => {
    if (/qa-(event|room|activity|incident)-label/.test(outgoing.url())) {
      markerRequests.push(new URL(outgoing.url()).pathname);
    }
  });
  const headers = await manager(page, request, "qa6-literal-text");
  const eventName = "QA Conference <qa-event-label> O'Neill -- rehearsal";
  const roomName = "Room <qa-room-label>";
  const activityName = "Talk <qa-activity-label>";
  const report = "Review the schedule for <qa-incident-label> in O’Neill’s room.";
  const response = await request.post("/api/v1/events", { headers, data: {
    name: eventName, timezone: "UTC", starts_at: "2027-05-20T09:00:00Z", ends_at: "2027-05-20T17:00:00Z",
    resources: [{ code: "ROOM-A", name: roomName, kind: "ROOM", capacity: 100 }],
    activities: [{ title: activityName, code: "TOPIC", duration_minutes: 60 }],
  } });
  expect(response.status()).toBe(201);
  const root = `/events/${(await response.json()).id}`;
  expect((await request.post(`/api/v1${root}/incidents`, { headers, data: { raw_text: report } })).status()).toBe(201);

  await page.goto("/events");
  const search = page.getByRole("textbox", { name: "Search events" });
  await search.fill("<qa-event-label> O'Neill --");
  await expect(page.getByRole("article", { name: eventName })).toBeVisible();
  await expect(page.locator("qa-event-label")).toHaveCount(0);
  await page.goto(`${root}/resources`);
  await page.getByRole("textbox", { name: "Search resources" }).fill("<qa-room-label>");
  await expect(page.getByRole("button", { name: /Room <qa-room-label>/ })).toBeVisible();
  await expect(page.locator("qa-room-label")).toHaveCount(0);
  await page.goto(`${root}/schedule`);
  await expect(page.getByRole("button", { name: activityName, exact: true }).first()).toBeVisible();
  await expect(page.locator("qa-activity-label")).toHaveCount(0);
  await page.goto(`${root}/incidents`);
  await expect(page.getByText(report, { exact: true }).first()).toBeVisible();
  await expect(page.locator("qa-incident-label")).toHaveCount(0);
  await page.goto(`${root}/history`);
  await page.getByRole("button", { name: /Event created/ }).first().click();
  const details = page.getByRole("dialog", { name: "Audit details" });
  await expect(details).toBeVisible();
  await expect(details.getByText(eventName, { exact: true }).first()).toBeVisible();
  await expect(details.locator("qa-event-label")).toHaveCount(0);
  expect(markerRequests).toEqual([]);
  const invalid = await request.patch(`/api/v1${root}`, {
    headers: { ...headers, "If-Match": "1" }, data: { name: "<qa-event-label>".repeat(30) },
  });
  expect(invalid.status()).toBe(422);
  expect((await invalid.text()).includes("<qa-event-label>")).toBe(false);
});

test("R6-003D/004D a late unauthorized write cannot clear a new account session", async ({ page, request }, info) => {
  async function signup(label: string, fromPublicPage = false) {
    if (fromPublicPage) await page.getByRole("banner").getByRole("link", { name: "Sign up", exact: true }).click();
    else await page.goto("/register");
    await page.getByLabel("Full name", { exact: true }).fill(label);
    await page.getByLabel("Email address", { exact: true }).fill(`${crypto.randomUUID()}@example.com`);
    await page.getByLabel("Password", { exact: true }).fill("Round6SessionFixture!2027");
    await page.getByLabel("Confirm password", { exact: true }).fill("Round6SessionFixture!2027");
    const created = page.waitForResponse(response => response.url().endsWith("/auth/register"));
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    await expect(page.getByRole("heading", { name: "My Events" })).toBeVisible();
    return { Authorization: `Bearer ${(await response.json()).access_token}` };
  }

  const accountA = await signup("QA Session A");
  const own = await seed(request, accountA, "F2");
  await page.goto(`${own.root}/settings`);
  const eventName = page.getByRole("textbox", { name: "Event name", exact: true });
  await expect(eventName).toHaveValue(own.baseline.event.name);
  await eventName.fill("An expired save must not alter the event");
  let dispatch!: () => void;
  const reached = new Promise<void>(resolve => { dispatch = resolve; });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let processed!: (status: number) => void;
  const lateResult = new Promise<number>(resolve => { processed = resolve; });
  await page.route(route => route.pathname === `/api/v1${own.root}`, async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    dispatch();
    await wait;
    const headers = { ...route.request().headers() };
    delete headers.authorization;
    const rejection = await route.fetch({ headers });
    await route.fulfill({ response: rejection });
    processed(rejection.status());
  });
  try {
    await page.getByRole("button", { name: "Save event details" }).click();
    await reached;
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(await page.evaluate(() => sessionStorage.getItem("missionflow_token"))).toBeNull();
    const accountB = await signup("QA Session B", true);
    await expect(page.getByRole("heading", { name: "Your first event starts here" })).toBeVisible();
    release();
    expect(await lateResult).toBe(401);
    await expect(page.getByRole("heading", { name: "Your first event starts here" })).toBeVisible();
    await expect(page.getByText("QA Session B", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => Boolean(sessionStorage.getItem("missionflow_token")))).toBe(true);
    const denied = await request.get(`/api/v1${own.root}/snapshot`, { headers: accountB });
    expect(denied.status()).toBe(404);
    expect(await own.snapshot()).toEqual(own.baseline);
    expect(await page.evaluate(() => !window.location.href.includes("missionflow_token"))).toBe(true);
    await info.attach("late-session-result.json", { body: JSON.stringify({ lateStatus: 401, foreignStatus: 404 }),
      contentType: "application/json" });
  } finally {
    release();
  }
});

test("R6-013B draft clarification timeout retries the same draft", async ({ page, request }) => {
  const headers = await manager(page, request, "qa6-draft-clarification-retry");
  await page.goto("/events/new");
  await page.getByRole("button", { name: /Create with AI/ }).click();
  await page.getByLabel("Event brief").fill("Create Q5 Language Workshop. Ask about missing seating capacity.");
  const draftCreated = page.waitForResponse(response => response.url().endsWith("/event-drafts/interpret"));
  await page.getByRole("button", { name: "Generate event draft" }).click();
  const initial = await draftCreated;
  expect(initial.ok()).toBe(true);
  const draft: DraftSession = await initial.json();
  expect(draft.draft.resource_placeholders[0].capacity).toBeNull();
  const path = `/api/v1/event-drafts/${draft.id}`;
  const form = page.getByLabel("Clarification answers");
  const answers = `Controlled failed clarification. Room A has 100 seats. Reference ${crypto.randomUUID()}.`;
  await form.fill(answers);
  const update = page.getByRole("button", { name: "Update AI draft" });
  const failed = page.waitForResponse(response => response.url().endsWith(`${path}/clarify`));
  await update.click();
  const timeout = await failed;
  expect(timeout.status()).toBe(504);
  expect((await timeout.json()).detail.code).toBe("AI_TIMEOUT");
  await expect(page.getByText("The AI provider timed out. Retry this step.", { exact: true })).toBeVisible();
  await expect(form).toHaveValue(answers);
  const unchanged = await request.get(path, { headers });
  expect(await unchanged.json()).toMatchObject({ ...draft });

  const completed = page.waitForResponse(response => response.url().endsWith(`${path}/clarify`));
  await update.click();
  const retried = await completed;
  expect(retried.status()).toBe(200);
  const refined: DraftSession = await retried.json();
  expect(refined.id).toBe(draft.id);
  expect(refined.version).toBe(draft.version + 1);
  expect(refined.draft.activities).toEqual(draft.draft.activities);
  expect(refined.draft.resource_placeholders).toHaveLength(1);
  expect(refined.draft.resource_placeholders[0]).toMatchObject({ name: "Room A", capacity: 100, confirmed: false });
  expect(await (await request.get("/api/v1/events", { headers })).json()).toEqual([]);
});

test("R6-008D/013B delayed planner shows pending feedback and preserves both owned plans", async ({ browser, page, request }, info) => {
  const primaryHeaders = await manager(page, request, "qa6-delayed-planner");
  const primary = await seed(request, primaryHeaders, "F2");
  const secondContext = await browser.newContext({ baseURL: info.project.use.baseURL });
  try {
    const secondPage = await secondContext.newPage();
    const secondHeaders = await manager(secondPage, request, "qa6-manual-while-planner-waits");
    const secondary = await seed(request, secondHeaders, "F2");
    await page.goto(`${primary.root}/schedule`);
    await secondPage.goto(`${secondary.root}/overview`);
    await expect(secondPage.getByRole("heading", { name: "Equipment Quantity Test", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "AI Planner", exact: true }).click();
    const preferences = page.getByLabel("Scheduling preferences");
    const brief = "Controlled planner pause. Schedule Product Demonstration A from 12:00 to 13:00 in Room A. Keep all other activities unchanged.";
    await preferences.fill(brief);
    const generate = page.getByRole("button", { name: "Generate preview", exact: true });
    let requests = 0;
    page.on("request", event => { if (event.url().endsWith("/schedule/plan")) requests += 1; });
    await generate.evaluate(button => {
      button.addEventListener("click", () => {
        const started = performance.now();
        const observer = new MutationObserver(() => {
          if (button.getAttribute("aria-busy") === "true" || (button as HTMLButtonElement).disabled) {
            button.dataset.qaPendingMs = String(performance.now() - started);
            observer.disconnect();
          }
        });
        observer.observe(button, { attributes: true, childList: true, characterData: true, subtree: true });
      }, { once: true });
    });
    const failed = page.waitForResponse(response => response.url().endsWith("/schedule/plan"));
    await generate.click();
    const pending = page.getByRole("button", { name: "Building a schedule…" });
    await expect(pending).toBeDisabled();
    const elapsed = Number(await pending.getAttribute("data-qa-pending-ms"));
    expect(elapsed).toBeGreaterThan(0);
    expect(elapsed).toBeLessThanOrEqual(250);
    await pending.evaluate(button => (button as HTMLButtonElement).form?.requestSubmit());

    const health = await request.get(`http://127.0.0.1:${process.env.MISSIONFLOW_E2E_BACKEND_PORT}/health`);
    expect(health.ok()).toBe(true);
    const edited = await request.patch(`/api/v1${secondary.root}`, {
      headers: { ...secondHeaders, "If-Match": String(secondary.baseline.event.version) },
      data: { name: "Independent event saved during AI work" },
    });
    expect(edited.status()).toBe(200);
    const error = await failed;
    expect(error.status()).toBe(503);
    expect(requests).toBe(1);
    expect((await error.json()).detail.code).toBe("AI_PROVIDER_ERROR");
    await expect(page.getByText("The AI provider is temporarily unavailable.", { exact: true })).toBeVisible();
    await expect(preferences).toHaveValue(brief);
    expect(await primary.snapshot()).toEqual(primary.baseline);
    expect((await secondary.snapshot()).event.version).toBe(secondary.baseline.event.version + 1);

    const retried = page.waitForResponse(response => response.url().endsWith("/schedule/plan"));
    await generate.click();
    const preview = await retried;
    expect(preview.status()).toBe(200);
    expect((await preview.json()).status).toBe("FEASIBLE");
    await expect(page.getByRole("button", { name: "Apply schedule" })).toBeEnabled();
    expect(requests).toBe(2);
    expect(await primary.snapshot()).toEqual(primary.baseline);
    await info.attach("planner-feedback-ms.json", {
      body: JSON.stringify({ elapsed, requests, providerAttempts: "controlled" }), contentType: "application/json",
    });
  } finally {
    await secondContext.close();
  }
});
