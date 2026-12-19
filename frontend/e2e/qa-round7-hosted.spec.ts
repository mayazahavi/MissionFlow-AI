import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import axeCore from "axe-core";
import { readFileSync } from "node:fs";
import type { AuditEvent, EventSnapshot } from "../src/lib/types";

const hosted = process.env.MISSIONFLOW_E2E_ROUND7 === "1";
test.skip(!hosted, "Requires explicitly approved public Round 7 deployment.");
const apiOrigin = process.env.MISSIONFLOW_E2E_HOSTED_API!;
const webOrigin = process.env.MISSIONFLOW_E2E_HOSTED_WEB!;
const eventName = "QA7 Hosted Operations Workshop";
const password = "QA7SyntheticAccount123!";
const at = (clock: string) => `2027-05-20T${clock}:00+03:00`;
type Headers = Record<string, string>;

async function read<T>(api: APIRequestContext, path: string, headers: Headers): Promise<T> {
  const response = await api.get(`/api/v1${path}`, { headers });
  expect(response.status()).toBe(200);
  return response.json();
}

async function audit(page: Page, info: TestInfo, state: string) {
  await page.evaluate(axeCore.source);
  const findings = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: typeof axeCore }).axe;
    const result = await axe.run({ runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
    return result.violations.map(row => ({ id: row.id, impact: row.impact, targets: row.nodes.map(node => node.target) }));
  });
  await info.attach(`axe-${state}`, { contentType: "application/json", body: JSON.stringify(findings) });
  expect(findings).toEqual([]);
}

test("R7-013A/018A production public navigation, keyboard, mobile and accessibility", async ({ page }, info) => {
  const errors: string[] = [];
  const localRequests: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("request", request => {
    const url = new URL(request.url());
    if (["localhost", "127.0.0.1"].includes(url.hostname) || url.protocol === "http:") localRequests.push(url.origin);
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Plan the event.");
  await expect.poll(() => page.locator(".landing-visual img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await audit(page, info, "landing");
  await page.screenshot({ path: info.outputPath("landing.png") });
  await page.getByRole("link", { name: "Sign in", exact: true }).first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await audit(page, info, "login-validation");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/events/new");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("mobile-protected-route.png") });
  expect(errors).toEqual([]);
  expect(localRequests).toEqual([]);
});

test("R7-013B HTTPS, CORS and exact security policy on actual origins", async ({ playwright }, info) => {
  test.skip(info.project.name !== "chromium", "Network probes run once.");
  const api = await playwright.request.newContext({ baseURL: apiOrigin, ignoreHTTPSErrors: false });
  const web = await playwright.request.newContext({ baseURL: webOrigin, ignoreHTTPSErrors: false });
  try {
    for (const target of [apiOrigin, webOrigin]) {
      const redirect = await api.get(target.replace("https:", "http:"), { maxRedirects: 0 });
      expect([301, 302, 307, 308]).toContain(redirect.status());
      expect(redirect.headers().location).toContain(target);
    }
    const ready = await api.get("/ready", { timeout: 120_000 });
    expect(ready.status()).toBe(200);
    expect((await api.get("/health")).status()).toBe(200);
    for (const route of ["/docs", "/openapi.json", "/api/v1/round7-nonexistent"]) expect((await api.get(route)).status()).toBe(404);
    const opts = { "Access-Control-Request-Method": "PATCH", "Access-Control-Request-Headers": "authorization,if-match,content-type" };
    const allowed = await api.fetch("/api/v1/events", { method: "OPTIONS", headers: { ...opts, Origin: webOrigin } });
    expect(allowed.status()).toBe(200);
    expect(allowed.headers()["access-control-allow-origin"]).toBe(webOrigin);
    for (const name of ["authorization", "if-match", "content-type"]) expect(allowed.headers()["access-control-allow-headers"].toLowerCase()).toContain(name);
    const denied = await api.fetch("/api/v1/events", { method: "OPTIONS", headers: { ...opts, Origin: "https://untrusted.example.invalid" } });
    expect(denied.headers()["access-control-allow-origin"]).toBeUndefined();
    const unauthorized = await api.get("/api/v1/events", { headers: { Origin: webOrigin } });
    expect(unauthorized.status()).toBe(401);
    expect(unauthorized.headers()["access-control-allow-origin"]).toBe(webOrigin);
    expect(unauthorized.headers()["x-request-id"]).toBeTruthy();
    const index = await web.get("/events/new");
    expect(index.status()).toBe(200);
    expect(index.headers()["content-type"]).toContain("text/html");
    for (const headers of [ready.headers(), index.headers()]) {
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["referrer-policy"]).toBeTruthy();
    }
    expect(await index.text()).toContain(apiOrigin);
    await info.attach("safe-security-headers", { contentType: "application/json", body: JSON.stringify({ allowedOrigin: webOrigin, disallowedStatus: denied.status(), healthStatus: ready.status(), requestId: unauthorized.headers()["x-request-id"] }) });
  } finally { await api.dispose(); await web.dispose(); }
});

test("R7-016B/017C cold frontend sign-in recovers after natural idle", async ({ page }, info) => {
  const file = process.env.MISSIONFLOW_E2E_COLD_ACCOUNT_FILE;
  test.skip(!file || info.project.name !== "chromium", "Run once after actual natural idle with a synthetic account.");
  test.setTimeout(160_000);
  const account: { email: string; password: string } = JSON.parse(readFileSync(file!, "utf8"));
  expect(account.email).toMatch(/^qa6-gemini-a-.+@example\.com$/);
  await page.goto("/login");
  await page.getByLabel("Email address").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  const requests: string[] = [];
  page.on("request", request => {
    if (request.url().endsWith("/api/v1/auth/login") && request.method() === "POST") requests.push(request.method());
  });
  const submit = page.getByRole("button", { name: "Sign in", exact: true });
  const started = performance.now();
  const reply = page.waitForResponse(response => response.url().endsWith("/auth/login") && response.request().method() === "POST", { timeout: 120_000 });
  await submit.click();
  await expect(submit).toHaveAttribute("aria-busy", "true", { timeout: 3000 });
  await expect(submit).toBeDisabled();
  const response = await reply;
  expect(response.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "My Events", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("article", { name: "QA7 Gemini Workshop" })).toBeVisible();
  const duration = performance.now() - started;
  expect(duration).toBeLessThanOrEqual(120_000);
  expect(requests).toHaveLength(1);
  await info.attach("cold-frontend", { contentType: "application/json", body: JSON.stringify({ durationMs: duration, postCount: requests.length, status: response.status(), requestId: response.headers()["x-request-id"] }) });
  await page.screenshot({ path: info.outputPath("cold-recovered-portfolio.png") });
  await page.getByRole("button", { name: "Sign out" }).click();
});

test("R7-014 manual event, assignments, validation, lifecycle and owner isolation", async ({ page, playwright }, info) => {
  test.skip(info.project.name !== "chromium", "Hosted writes run once.");
  test.setTimeout(240_000);
  const api = await playwright.request.newContext({ baseURL: apiOrigin });
  const email = `qa7-hosted-${crypto.randomUUID()}@example.com`;
  const next = page.getByRole("button", { name: "Continue", exact: true });
  try {
    await page.goto("/register");
    await page.getByLabel("Full name").fill("QA7 Reviewer");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
    const registration = page.waitForResponse(response => response.url().endsWith("/auth/register") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    const registered = await registration;
    expect(registered.status()).toBe(201);
    const headers = { Authorization: `Bearer ${(await registered.json()).access_token}` };
    await expect(page.getByRole("heading", { name: "Your first event starts here" })).toBeVisible();
    expect(await read(api, "/events", headers)).toEqual([]);
    await page.getByRole("link", { name: "Create your first event" }).click();
    await page.getByRole("button", { name: /Create manually/ }).click();
    await page.getByLabel("Event name", { exact: true }).fill(eventName);
    await page.getByLabel("Venue", { exact: true }).fill("Tel Aviv");
    await page.getByLabel("Expected attendance", { exact: true }).fill("80");
    await page.getByLabel("Start in event time zone", { exact: true }).fill("2027-05-20 09:00");
    await page.getByLabel("End in event time zone", { exact: true }).fill("2027-05-20 17:00");
    await page.getByLabel("Time zone", { exact: true }).fill("Asia/Jerusalem");
    await next.click();
    for (const label of ["A", "B"]) {
      await page.getByRole("button", { name: "Add room" }).click();
      const row = page.locator("fieldset.edit-row").last();
      await row.getByLabel("Name", { exact: true }).fill(`Room ${label}`);
      await row.getByLabel("Capacity").fill("100");
      await row.getByLabel("Room features").fill("Projector, Wi-Fi");
    }
    await next.click();
    await page.getByRole("button", { name: "Add staff" }).click();
    let row = page.locator("fieldset.edit-row").last();
    await row.getByLabel("Name", { exact: true }).fill("Technician");
    await row.getByLabel("Roles").fill("AV technician");
    await page.getByRole("button", { name: "Add equipment" }).click();
    row = page.locator("fieldset.edit-row").last();
    await row.getByLabel("Name", { exact: true }).fill("Portable Projector");
    await row.getByLabel("Quantity").fill("2");
    await row.getByLabel("Equipment capabilities").fill("Portable Projector");
    await next.click();
    for (const title of ["Opening", "Workshop"]) {
      await page.getByRole("button", { name: "Add activity" }).click();
      row = page.locator("fieldset.edit-row").last();
      await row.getByLabel("Title").fill(title);
      await row.getByLabel("Duration in minutes").fill("60");
      await row.getByLabel("Expected attendance").fill("80");
      await row.getByLabel("Required room features").fill("Projector");
      await row.locator("summary").filter({ hasText: "Staff and equipment requirements" }).click();
      await row.getByRole("button", { name: "Add staff requirement" }).click();
      await row.getByLabel("Role", { exact: true }).fill("AV technician");
      await row.getByRole("button", { name: "Add equipment requirement" }).click();
      await row.getByLabel("Equipment capability").fill("Portable Projector");
      if (title === "Workshop") {
        await row.locator("summary").filter({ hasText: "Dependencies" }).click();
        await row.getByLabel("After Opening").check();
      }
    }
    await next.click();
    const creation = page.waitForResponse(response => response.url().endsWith("/api/v1/events") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Create draft", exact: true }).click();
    const created = await creation;
    expect(created.status()).toBe(201);
    const root = `/events/${(await created.json()).id}`;
    const snapshot = () => read<EventSnapshot>(api, `${root}/snapshot`, headers);
    const history = () => read<AuditEvent[]>(api, `${root}/history`, headers);
    const draft = await snapshot();
    expect(draft.event.timezone).toBe("Asia/Jerusalem");
    expect(Date.parse(draft.event.starts_at)).toBe(Date.parse(at("09:00")));
    expect(draft.resources).toHaveLength(4);
    expect(draft.activities.every(item => item.duration_minutes === 60 && !item.starts_at && !item.room_id)).toBe(true);
    // Production CSS optimization must not translate a right-aligned drawer
    // using the centered dialog's utilities. Check both desktop and mobile.
    for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size);
      await page.goto(`${root}/schedule`);
      await page.getByRole("button", { name: "AI Planner", exact: true }).click();
      const planner = page.getByRole("dialog", { name: "AI Schedule Planner" });
      await expect(planner).toBeVisible();
      const box = await planner.boundingBox();
      expect(box).not.toBeNull();
      expect(Math.abs(box!.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(box!.x + box!.width - size.width)).toBeLessThanOrEqual(1);
      const generate = planner.getByRole("button", { name: "Generate preview", exact: true });
      await generate.scrollIntoViewIfNeeded();
      await expect(generate).toBeInViewport();
      if (size.width === 1280 && process.env.MISSIONFLOW_E2E_VERIFY_GATE_OFF === "1") {
        await planner.getByLabel("Scheduling preferences").fill("Plan the synthetic workshop.");
        const pending = page.waitForResponse(response => response.url().endsWith("/schedule/plan") && response.request().method() === "POST");
        await generate.click();
        const refused = await pending;
        expect(refused.status()).toBe(503);
        expect((await refused.json()).detail.code).toBe("AI_DISABLED");
        await expect(planner.getByText(/AI is temporarily disabled/i)).toBeVisible();
        await expect(generate).toBeEnabled();
        expect(await snapshot()).toEqual(draft);
        await page.screenshot({ path: info.outputPath("ai-disabled-retry.png") });
      }
      await planner.getByRole("button", { name: "Close", exact: true }).click();
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    for (const [index, title] of ["Opening", "Workshop"].entries()) {
      const item = draft.activities.find(activity => activity.title === title)!;
      await page.goto(`${root}/schedule?activity=${item.id}`);
      await page.getByLabel("Timing").selectOption("scheduled");
      await page.getByRole("combobox", { name: "Room", exact: true }).selectOption({ label: `Room ${index === 0 ? "A" : "B"}` });
      await page.getByLabel("Start time", { exact: true }).fill(`2027-05-20 ${index === 0 ? "10:00" : "11:00"}`);
      await page.getByLabel("End time", { exact: true }).fill(`2027-05-20 ${index === 0 ? "11:00" : "12:00"}`);
      await page.getByText(/Assigned staff and equipment/).click();
      await page.getByLabel("Technician", { exact: true }).check();
      await page.getByLabel("Portable Projector", { exact: true }).check();
      if (index === 0) await page.getByLabel(/Lock this activity/).check();
      await page.getByRole("button", { name: "Save activity" }).click();
      await expect.poll(async () => (await snapshot()).activities.find(activity => activity.id === item.id)?.assignments.length).toBe(2);
    }
    await page.goto(`${root}/schedule`);
    await page.getByRole("button", { name: "Validate schedule" }).click();
    await expect.poll(async () => (await snapshot()).event.status).toBe("READY");
    const validated = await snapshot();
    expect(validated.validation.feasible).toBe(true);
    await page.screenshot({ path: info.outputPath("validated-schedule.png") });
    await page.goto(`${root}/settings`);
    await page.getByLabel("Venue", { exact: true }).fill("Tel Aviv Conference Centre");
    const editStarted = performance.now();
    await page.getByRole("button", { name: "Save event details" }).click();
    await expect.poll(async () => (await snapshot()).event.version).toBe(validated.event.version + 1);
    const editDuration = performance.now() - editStarted;
    await info.attach("settings-edit-latency", { contentType: "application/json", body: JSON.stringify({ endToEndMs: editDuration }) });
    expect(editDuration).toBeLessThanOrEqual(3000);
    // A settings edit invalidates the previous readiness check.
    await page.goto(`${root}/schedule`);
    await page.getByRole("button", { name: "Validate schedule" }).click();
    await expect.poll(async () => (await snapshot()).event.status).toBe("READY");
    await page.goto(`${root}/settings`);
    const beforeActivate = await snapshot();
    const beforeActivateHistory = await history();
    await page.getByRole("button", { name: "Activate event", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Activate event", exact: true }).click();
    await expect.poll(async () => (await snapshot()).event.status).toBe("LIVE");
    const placed = await snapshot();
    expect(placed.event.version).toBe(beforeActivate.event.version + 1);
    expect(await history()).toHaveLength(beforeActivateHistory.length + 1);
    const opening = placed.activities.find(item => item.title === "Opening")!;
    const workshop = placed.activities.find(item => item.title === "Workshop")!;
    const bad = await api.patch(`/api/v1${root}/activities/${workshop.id}`, { headers: { ...headers, "If-Match": String(placed.event.version) }, data: { starts_at: at("10:00"), ends_at: at("11:00") } });
    expect(bad.status()).toBeGreaterThanOrEqual(400);
    expect(await snapshot()).toEqual(placed);
    const other = await api.post("/api/v1/auth/register", { data: { full_name: "QA7 Foreign Reviewer", email: `qa7-foreign-${crypto.randomUUID()}@example.com`, password, password_confirmation: password } });
    expect(other.status()).toBe(201);
    const foreign = { Authorization: `Bearer ${(await other.json()).access_token}` };
    const originalHistory = await history();
    expect((await api.get(`/api/v1${root}/snapshot`, { headers: foreign })).status()).toBe(404);
    expect((await api.patch(`/api/v1${root}/activities/${opening.id}`, { headers: { ...foreign, "If-Match": String(placed.event.version) }, data: { title: "Foreign edit" } })).status()).toBe(404);
    const deniedAI = await api.post(`/api/v1${root}/schedule/plan`, { headers: foreign, data: { text: "Plan the event" } });
    if (deniedAI.status() === 503) {
      expect((await deniedAI.json()).detail.code).toBe("AI_DISABLED");
    } else {
      expect(deniedAI.status()).toBe(404);
    }
    expect((await api.get(`/api/v1${root}/snapshot`, { headers: { Authorization: "Bearer invalid-token" } })).status()).toBe(401);
    const otherEvent = await api.post("/api/v1/events", { headers: foreign, data: {
      name: "QA7 Foreign Event", timezone: "Asia/Jerusalem", starts_at: at("09:00"), ends_at: at("17:00"),
      resources: [{ code: "ROOM-X", name: "Foreign Room", kind: "ROOM", capacity: 100 }],
    } });
    expect(otherEvent.status()).toBe(201);
    const otherSnapshot = await read<EventSnapshot>(api, `/events/${(await otherEvent.json()).id}/snapshot`, foreign);
    const illegalReference = await api.patch(`/api/v1${root}/activities/${workshop.id}`, {
      headers: { ...headers, "If-Match": String(placed.event.version) }, data: { room_id: otherSnapshot.resources[0].id },
    });
    expect(illegalReference.status()).toBeGreaterThanOrEqual(400);
    expect(await snapshot()).toEqual(placed);
    expect(await history()).toEqual(originalHistory);
    await page.goto(`${root}/overview`);
    await expect(page.getByRole("heading", { name: eventName, exact: true })).toBeVisible();
    await page.goto(`${root}/resources`);
    await expect(page.getByRole("heading", { name: "Resources", exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath("resources.png") });
    const latencies: number[] = [];
    for (let sample = 0; sample < 10; sample++) {
      const start = performance.now();
      await snapshot();
      latencies.push(performance.now() - start);
    }
    latencies.sort((a, b) => a - b);
    await info.attach("warm-snapshot-latencies", { contentType: "application/json", body: JSON.stringify({ samples: latencies, p50: latencies[4], p95: latencies[9], max: latencies[9] }) });
    expect(latencies[9]).toBeLessThanOrEqual(2000);
    for (const [action, status] of [["Complete event", "COMPLETED"], ["Archive event", "ARCHIVED"]]) {
      const before = await snapshot();
      const auditBefore = await history();
      await page.goto(`${root}/settings`);
      await page.getByRole("button", { name: action, exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: action, exact: true }).click();
      await expect.poll(async () => (await snapshot()).event.status).toBe(status);
      expect((await snapshot()).event.version).toBe(before.event.version + 1);
      expect(await history()).toHaveLength(auditBefore.length + 1);
    }
    const archived = await snapshot();
    await page.getByRole("button", { name: "Archived 1", exact: true }).click();
    await expect(page.getByRole("article", { name: eventName })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.goto(`${root}/history`);
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    const login = page.waitForResponse(response => response.url().endsWith("/auth/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const signedIn = await login;
    expect(signedIn.status()).toBe(200);
    headers.Authorization = `Bearer ${(await signedIn.json()).access_token}`;
    await expect(page.getByRole("heading", { name: "History", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "History", exact: true })).toBeVisible();
    expect(await snapshot()).toEqual(archived);
    await audit(page, info, "history");
    await page.screenshot({ path: info.outputPath("history-after-relogin.png") });
  } finally { await api.dispose(); }
});
