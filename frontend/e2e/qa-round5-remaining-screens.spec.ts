import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

import type { AuditEvent, EventSnapshot } from "../src/lib/types";
import { manager } from "./qa-event-fixtures";

const enabled = process.env.MISSIONFLOW_E2E_ROUND6 === "1"
  ? (process.env.MISSIONFLOW_E2E_PROVIDER_MODE ?? "controlled") === "controlled"
  : process.env.MISSIONFLOW_E2E_ROUND5 === "1" && process.env.MISSIONFLOW_E2E_LIVE_AI !== "1";
test.skip(!enabled, "Uses the isolated Round 5 controlled browser suite.");
test.describe.configure({ timeout: 110_000 });

const at = (time: string) => `2027-05-20T${time}:00+03:00`;
const password = "Round5PrivateFixture123!";

async function isolatedDatabaseFixture(source: string, ...args: string[]) {
  const cwd = resolve("../backend");
  const localPython = resolve(cwd, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python");
  const python = process.env.MISSIONFLOW_BACKEND_PYTHON ?? (existsSync(localPython) ? localPython : "python");
  const database = process.env.MISSIONFLOW_E2E_DATABASE_PATH!;
  const opening = [
    "from pathlib import Path", "import sqlite3, sys",
    "database = Path(sys.argv[1]).resolve()",
    "assert database.parent == Path('data').resolve() and database.name.startswith(('missionflow-playwright-round5-', 'missionflow-playwright-round6-'))",
  ].join("\n");
  await promisify(execFile)(python, ["-c", `${opening}\n${source}`, database, ...args], { cwd });
}

async function api<T>(request: APIRequestContext, path: string, headers: Record<string, string>): Promise<T> {
  const response = await request.get(`/api/v1${path}`, { headers });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json() as Promise<T>;
}

async function makeEvent(request: APIRequestContext, headers: Record<string, string>, fields: Record<string, unknown> = {}) {
  const response = await request.post("/api/v1/events", { headers, data: {
    name: "QA5 Operations Workshop", starts_at: at("09:00"), ends_at: at("17:00"), timezone: "Asia/Jerusalem", ...fields,
  } });
  expect(response.status(), await response.text()).toBe(201);
  return `/events/${(await response.json()).id}`;
}

async function enterLogin(page: Page, email: string) {
  await page.getByLabel("Email address", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
}

async function signUp(page: Page, label: string) {
  const email = `qa5-${label}-${crypto.randomUUID()}@example.com`;
  await page.goto("/");
  await page.getByRole("link", { name: "Get started", exact: true }).first().click();
  await page.getByLabel("Full name").fill("Round 5 Browser Reviewer");
  await enterLogin(page, email);
  await page.getByLabel("Confirm password").fill(password);
  const reply = page.waitForResponse(response => response.url().endsWith("/auth/register") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  const created = await reply;
  expect(created.status(), await created.text()).toBe(201);
  const identity = await created.json();
  const headers = { Authorization: `Bearer ${identity.access_token}` };
  expect(await created.text()).not.toContain(password);
  await expect(page.getByRole("heading", { name: "Your first event starts here" })).toBeVisible();
  return { email, headers };
}

test("R5-001A/B anonymous home separates sign-in and registration", async ({ page }, info) => {
  const calls: string[] = [];
  page.on("request", request => {
    if (/\/api\/v1\/(?:events|event-drafts|incidents)(?:\/|$)/.test(request.url())) calls.push(request.url());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Plan the event.");
  await expect(page.getByText("Product example", { exact: true })).toHaveCount(4);
  await expect.poll(() => page.locator(".landing-visual img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("link", { name: "Capabilities", exact: true }).click();
  await expect(page).toHaveURL(/#features$/);
  await page.getByRole("link", { name: "See how it works", exact: true }).click();
  await expect(page).toHaveURL(/#how-it-works$/);
  await page.getByRole("link", { name: "Sign in", exact: true }).first().click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goBack();
  await page.screenshot({ path: info.outputPath("landing.png"), fullPage: true });
  await page.getByRole("link", { name: "Get started", exact: true }).first().click();
  await expect(page).toHaveURL(/\/register$/);
  expect(calls).toEqual([]);
});

test("R5-001B/C-CODE public artwork failure keeps the CTA and signed-in home opens the portfolio", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await page.route("**/imagery/summit-stage.jpg", route => route.abort());
  await page.goto("/");
  const hero = page.locator(".landing-visual img");
  await expect.poll(() => hero.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth === 0)).toBe(true);
  await expect(page.getByRole("link", { name: "Get started", exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("landing-image-unavailable.png"), fullPage: true });
  await manager(page, request, "qa5-public-auth");
  let release!: () => void;
  const deferred = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/v1/auth/me", async route => { await deferred; await route.continue(); });
  await page.reload();
  await expect(page.getByText("Checking your session…")).toBeVisible();
  await expect(page.getByRole("link", { name: "Get started" })).toHaveCount(0);
  release();
  await page.getByRole("link", { name: "Open workspace" }).click();
  await expect(page).toHaveURL(/\/events$/);
});

for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
  test(`R5-001C/014A landing and auth fit ${size.width}×${size.height}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    await page.goto("/");
    const start = page.getByRole("link", { name: "Get started", exact: true }).first();
    await expect(start).toBeVisible();
    for (const overflow of ["body", "html"]) {
      expect(await page.locator(overflow).evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(size.width);
    }
    await page.screenshot({ path: info.outputPath("landing.png"), fullPage: true });
    await start.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await expect(page.getByLabel("Full name")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
    expect(await page.locator("html").evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(size.width);
    await page.screenshot({ path: info.outputPath("register.png"), fullPage: true });
  });
}

test("R5-000B/002A/002D/002E/003A isolated registration, session storage, safe deep links and owner switching", async ({ page, context, request }, info) => {
  const calls: string[] = [];
  page.on("request", req => {
    if (/(event-drafts|schedule\/plan|\/interpret|\/simulate)/.test(req.url())) calls.push(req.url());
  });
  const first = await signUp(page, "identity-a");
  await page.reload();
  const account = await api<{ email: string }>(request, "/auth/me", first.headers);
  expect(account.email).toBe(first.email);
  await page.getByRole("link", { name: "Create your first event" }).click();
  await expect(page.getByRole("group", { name: "Creation method" })).toBeVisible();
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your first event starts here" })).toBeVisible();
  expect(await api(request, "/events", first.headers)).toEqual([]);
  const root = await makeEvent(request, first.headers, { name: "QA5 Alpha Private Venue" });
  await page.goto(`${root}/overview`);
  await expect(page.getByRole("heading", { name: "QA5 Alpha Private Venue" })).toBeVisible();
  const separateTab = await context.newPage();
  await separateTab.goto(`${root}/overview`);
  await expect(separateTab).toHaveURL(/\/login$/);
  await separateTab.close();
  const opening = page.waitForEvent("popup");
  await page.evaluate(() => window.open(window.location.href, "_blank"));
  const openerTab = await opening;
  await expect(openerTab.getByRole("heading", { name: "QA5 Alpha Private Venue" })).toBeVisible();
  await openerTab.close();
  expect(await page.evaluate(() => Boolean(sessionStorage.getItem("missionflow_token")) && !JSON.stringify({ ...sessionStorage, ...localStorage }).includes("Round5PrivateFixture123!"))).toBe(true);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "QA5 Alpha Private Venue" })).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("missionflow_token"))).toBeNull();
  const second = await signUp(page, "identity-b");
  expect(await api(request, "/events", second.headers)).toEqual([]);
  await page.goto(`${root}/history`);
  await expect(page.getByText("Event not found", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "QA5 Alpha Private Venue" })).toHaveCount(0);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.goto(`${root}/settings`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await enterLogin(page, first.email);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${root}/settings$`));
  expect(calls).toEqual([]);
  await page.screenshot({ path: info.outputPath("owned-settings-restored.png") });
});

test("R5-002B/C/D browser validation, deduplicated login and recoverable expired session", async ({ page, request }, info) => {
  await page.goto("/register");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Enter your full name.", { exact: true })).toBeVisible();
  await page.getByLabel("Full name").fill("   ");
  await page.getByLabel("Email address").fill("qa@");
  await page.getByLabel("Password", { exact: true }).fill("p".repeat(11));
  await page.getByLabel("Confirm password").fill("q".repeat(12));
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByLabel("Email address")).toHaveAttribute("aria-invalid", "true");
  await page.screenshot({ path: info.outputPath("register-validation.png") });
  const email = `qa5-login-${crypto.randomUUID()}@example.com`;
  const created = await request.post("/api/v1/auth/register", { data: { email, full_name: "QA Browser Login", password, password_confirmation: password } });
  expect(created.status()).toBe(201);
  const headers = { Authorization: `Bearer ${(await created.json()).access_token}` };
  const root = await makeEvent(request, headers, { name: "Session Check QA" });
  await page.goto("/login");
  await enterLogin(page, email);
  let submits = 0;
  await page.route("**/api/v1/auth/login", async route => {
    submits++;
    if (submits === 1) await route.fulfill({ status: 503, json: { detail: "Sign-in temporarily unavailable. Try again." } });
    else await route.continue();
  });
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Sign-in temporarily unavailable. Try again.")).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveValue(email);
  await page.getByRole("button", { name: "Sign in", exact: true }).dblclick();
  await expect(page.getByRole("heading", { name: "My Events" })).toBeVisible();
  expect(submits).toBe(2);
  await page.route(`**/api/v1${root}/snapshot`, route => route.fulfill({ status: 401, json: { detail: "Invalid or expired token" } }), { times: 1 });
  await page.getByRole("link", { name: "Open event" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("missionflow_token"))).toBeNull();
  await enterLogin(page, email);
  await page.getByLabel("Password", { exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Session Check QA" })).toBeVisible({ timeout: 15_000 });
});

test("R5-009A/C/E/010A/E/013C timezone-only save, lost response, stale rebase and real audit details", async ({ page, request, context }, info) => {
  const headers = await manager(page, request, "qa5-settings");
  const root = await makeEvent(request, headers, { venue: { name: "Tel Aviv" } });
  const before = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  await page.goto(`${root}/settings`);
  await page.getByLabel("Time zone", { exact: true }).fill("UTC");
  await expect(page.getByLabel("Start in event time zone", { exact: true })).toHaveValue("2027-05-20 06:00");
  let aborted = false;
  await page.route(`**/api/v1${root}`, async route => {
    if (route.request().method() !== "PATCH" || aborted) return route.continue();
    aborted = true;
    const committed = await route.fetch();
    expect(committed.ok(), await committed.text()).toBe(true);
    await route.abort("failed");
  });
  const save = page.getByRole("button", { name: "Save event details" });
  await save.click();
  await expect(page.getByText(/Couldn’t connect/)).toBeVisible();
  await save.click();
  await expect(page.getByRole("button", { name: "Review latest version" })).toBeVisible();
  await page.getByRole("button", { name: "Review latest version" }).click();
  await expect(page.getByLabel("Time zone", { exact: true })).toHaveValue("UTC");
  const zoned = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  expect([zoned.event.starts_at, zoned.event.ends_at]).toEqual([before.event.starts_at, before.event.ends_at]);
  expect(zoned.event.version).toBe(before.event.version + 1);
  const second = await context.newPage();
  await second.addInitScript(token => sessionStorage.setItem("missionflow_token", token), headers.Authorization.slice(7));
  await second.goto(`${root}/settings`);
  await second.getByLabel("Venue", { exact: true }).fill("Herzliya");
  await second.getByRole("button", { name: "Save event details" }).click();
  await expect(second.getByText("Event details saved")).toBeVisible();
  await page.getByLabel("Event name", { exact: true }).fill("QA5 Operations Workshop Revised");
  await save.click();
  await page.getByRole("button", { name: "Review latest version" }).click();
  await expect(page.getByLabel("Venue", { exact: true })).toHaveValue("Herzliya");
  await expect(page.getByLabel("Event name", { exact: true })).toHaveValue("QA5 Operations Workshop Revised");
  await save.click();
  await expect(page.getByText("Event details saved")).toBeVisible();
  await second.close();
  const ledger = await api<AuditEvent[]>(request, `${root}/history`, headers);
  expect(ledger.map(row => [row.old_version, row.new_version])).toEqual([[3, 4], [2, 3], [1, 2], [0, 1]]);
  await page.goto(`${root}/history`);
  const settingsOrigin = page.getByLabel("Origin");
  await settingsOrigin.selectOption("settings");
  const rows = page.getByRole("list", { name: "Audit history" }).getByRole("button");
  await expect(rows).toHaveCount(3);
  await rows.first().focus();
  await page.keyboard.press("Enter");
  const audit = page.getByRole("dialog", { name: "Audit details" });
  await expect(audit.getByText("QA5 Operations Workshop Revised", { exact: true })).toBeVisible();
  await expect(audit.locator("time")).toHaveAttribute("datetime", ledger[0].created_at);
  await audit.getByText("Audit references", { exact: true }).click();
  await expect(audit.getByText(ledger[0].request_id!, { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("history-audit.png") });
  await page.keyboard.press("Escape");
  await expect(rows.first()).toBeFocused();
  await settingsOrigin.selectOption("manager_approval");
  await expect(page.getByRole("heading", { name: "No matching changes" })).toBeVisible();
});

test("R5-004A/005C/007C/008/011/017 new account to approved recovery, isolated simulation and archive", async ({ page, request, browser }, info) => {
  test.setTimeout(220_000);
  const { headers, email } = await signUp(page, "manual-journey");
  await page.getByRole("link", { name: "Create your first event" }).click();
  await page.getByRole("button", { name: /Create manually/ }).click();
  await page.getByLabel("Event name", { exact: true }).fill("QA5 Operations Workshop");
  await page.getByLabel("Venue", { exact: true }).fill("Tel Aviv");
  await page.getByLabel("Expected attendance", { exact: true }).fill("80");
  await page.getByLabel("Start in event time zone", { exact: true }).fill("2027-05-20 09:00");
  await page.getByLabel("End in event time zone", { exact: true }).fill("2027-05-20 17:00");
  await page.getByLabel("Time zone", { exact: true }).fill("Asia/Jerusalem");
  await page.locator("details.event-description summary").click();
  await page.getByLabel("Event description").fill("QA workshop for planning and operational recovery");
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByLabel("Venue", { exact: true })).toHaveValue("Tel Aviv");
  await next.click();
  for (const suffix of ["A", "B"]) {
    await page.getByRole("button", { name: "Add room", exact: true }).click();
    const row = page.locator("fieldset.edit-row").last();
    await row.getByLabel("Name", { exact: true }).fill(`Room ${suffix}`);
    await row.getByLabel("Capacity").fill("100");
    await row.getByLabel("Room features").fill("Projector, Wi-Fi");
  }
  await next.click();
  for (const suffix of ["A", "B"]) {
    await page.getByRole("button", { name: "Add staff", exact: true }).click();
    const row = page.locator("fieldset.edit-row").last();
    await row.getByLabel("Name", { exact: true }).fill(`Technician ${suffix}`);
    await row.getByLabel("Roles").fill("AV technician");
  }
  await page.getByRole("button", { name: "Add equipment", exact: true }).click();
  const equipment = page.locator("fieldset.edit-row").last();
  await equipment.getByLabel("Name", { exact: true }).fill("Portable Projector");
  await equipment.getByLabel("Quantity").fill("2");
  await equipment.getByLabel("Equipment capabilities").fill("Portable Projector");
  await next.click();
  for (const [title, attendance, feature] of [["Opening", "80", "Projector"], ["Workshop", "40", "Wi-Fi"]]) {
    await page.getByRole("button", { name: "Add activity", exact: true }).click();
    const row = page.locator("fieldset.edit-row").last();
    await row.getByLabel("Title").fill(title);
    await row.getByLabel("Duration in minutes").fill("60");
    await row.getByLabel("Expected attendance").fill(attendance);
    await row.getByLabel("Required room features").fill(feature);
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
  await expect(page.getByRole("heading", { name: "Required scheduling rules" })).toBeVisible();
  expect(await api(request, "/events", headers)).toEqual([]);
  const saved = page.waitForResponse(response => response.url().endsWith("/api/v1/events") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Create draft", exact: true }).dblclick();
  const committed = await saved;
  expect(committed.status(), await committed.text()).toBe(201);
  const root = `/events/${(await committed.json()).id}`;
  const snapshot = () => api<EventSnapshot>(request, `${root}/snapshot`, headers);
  const history = () => api<AuditEvent[]>(request, `${root}/history`, headers);
  const draft = await snapshot();
  expect(draft.event.version).toBe(1);
  expect(draft.resources).toHaveLength(5);
  expect(draft.activities.every(row => !row.starts_at && !row.room_id && row.duration_minutes === 60)).toBe(true);
  const originalDependency = draft.planning_rules?.dependencies;
  expect(originalDependency).toHaveLength(1);
  expect(await api<unknown[]>(request, "/events", headers)).toHaveLength(1);
  await page.goto(`${root}/overview`);
  await page.getByText("Setup checklist", { exact: true }).click();
  await expect(page.getByRole("link", { name: "Required staff and equipment assigned, pending" })).toBeVisible();
  await page.getByRole("link", { name: "Continue planning" }).click();
  await page.getByRole("button", { name: "AI Planner", exact: true }).click();
  await page.getByLabel("Scheduling preferences").fill("Schedule Opening on May 20, 2027, from 10:00 to 11:00 in Room A and Workshop from 11:00 to 12:00 in Room B. Keep all resource requirements and the Opening-before-Workshop dependency.");
  await page.getByRole("button", { name: "Generate preview" }).click();
  await expect(page.getByRole("button", { name: "Apply schedule" })).toBeEnabled({ timeout: 40_000 });
  expect(await snapshot()).toEqual(draft);
  await page.getByRole("button", { name: "Apply schedule" }).click();
  await expect.poll(async () => (await snapshot()).event.version).toBe(2);
  await page.goto(`${root}/schedule`);
  await page.getByText("Saved scheduling requirements", { exact: true }).click();
  for (let count = 0; count < 2; count++) {
    const pending = (await snapshot()).planning_rules?.constraints ?? [];
    if (!pending.length) break;
    const rule = page.locator(".item-stack > li").filter({ hasText: /Room [AB]/ }).filter({ visible: true });
    await rule.first().getByRole("button", { name: "Remove requirement" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Remove/ }).click();
    await expect.poll(async () => (await snapshot()).planning_rules?.constraints?.length ?? 0).toBeLessThan(pending.length);
  }
  const placed = await snapshot();
  expect(placed.planning_rules?.dependencies).toEqual(originalDependency);
  const [opening, workshop] = ["Opening", "Workshop"].map(title => placed.activities.find(row => row.title === title)!);
  expect(Date.parse(opening.ends_at!)).toBe(Date.parse(workshop.starts_at!));
  for (const [activity, person] of [[opening, "Technician A"], [workshop, "Technician B"]] as const) {
    await page.goto(`${root}/schedule?activity=${activity.id}`);
    await page.getByText(/Assigned staff and equipment/).click();
    const opposite = person.endsWith("A") ? "Technician B" : "Technician A";
    await page.getByLabel(opposite, { exact: true }).uncheck();
    await page.getByLabel(person, { exact: true }).check();
    await page.getByRole("button", { name: "Save activity" }).click();
    const staff = placed.resources.find(resource => resource.name === person)!;
    await expect.poll(async () => (await snapshot()).activities.find(row => row.id === activity.id)?.assignments.some(row => row.resource_id === staff.id)).toBe(true);
  }
  await page.goto(`${root}/schedule`);
  await page.getByRole("button", { name: "Validate schedule" }).click();
  await expect.poll(async () => (await snapshot()).event.status).toBe("READY");

  async function transition(action: string) {
    const before = await snapshot();
    const beforeAudit = await history();
    await page.goto(`${root}/settings`);
    await page.getByRole("button", { name: action, exact: true }).click();
    const confirm = page.getByRole("dialog");
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await snapshot()).toEqual(before);
    await page.getByRole("button", { name: action, exact: true }).click();
    await confirm.getByRole("button", { name: action, exact: true }).click();
    await expect.poll(async () => (await snapshot()).event.version).toBe(before.event.version + 1);
    expect(await history()).toHaveLength(beforeAudit.length + 1);
  }

  await transition("Activate event");
  expect((await snapshot()).event.status).toBe("LIVE");
  await page.goto(`${root}/overview`);
  await page.getByRole("link", { name: "Report incident" }).click();
  await page.getByLabel("What happened?").fill("Technician A is unavailable on May 20, 2027, from 10:00 to 11:00. Keep both activity durations and all mandatory requirements. Assign qualified available staff as needed. Both activities may be rescheduled if necessary.");
  await page.getByRole("button", { name: "Save and review" }).click();
  await page.getByRole("button", { name: "Analyze report" }).click();
  await page.getByRole("button", { name: "Confirm facts" }).click();
  await page.getByRole("button", { name: "Find recovery plans" }).click();
  await page.getByRole("button", { name: "Review and approve" }).click({ timeout: 40_000 });
  const preApproval = await snapshot();
  await page.screenshot({ path: info.outputPath("incident-approval.png") });
  await page.getByRole("button", { name: "Approve changes" }).click();
  await expect.poll(async () => (await snapshot()).event.version).toBe(preApproval.event.version + 1);
  const operational = await snapshot();
  const tech = operational.resources.find(resource => resource.name === "Technician A")!;
  expect(tech.outages).toHaveLength(1);
  const ledger = await history();
  expect(ledger[0]).toEqual(expect.objectContaining({
    action: "PROPOSAL_APPROVED", incident_id: tech.outages[0].incident_id,
    old_version: preApproval.event.version, new_version: operational.event.version,
  }));
  await page.goto(`${root}/history?audit=${ledger[0].id}`);
  await expect(page.getByRole("link", { name: "View incident" })).toHaveAttribute("href", `${root}/incidents/${tech.outages[0].incident_id}`);
  await page.getByText("Audit references", { exact: true }).click();
  await expect(page.getByText(ledger[0].proposal_id!, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Audit details" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("combobox", { name: "Incident", exact: true }).selectOption(tech.outages[0].incident_id);
  await page.getByRole("combobox", { name: "Origin", exact: true }).selectOption("manager_approval");
  await expect(page.getByRole("list", { name: "Audit history" }).getByRole("button")).toHaveCount(1);
  await page.goto(`${root}/simulations`);
  await page.getByLabel("What would you like to simulate?").fill("What if Room B is unavailable on May 20, 2027, from 11:00 to 12:00? Keep all activity durations, resource requirements and dependencies.");
  await page.getByRole("button", { name: "Review AI hypothesis" }).click();
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(page.getByRole("heading", { name: "Simulation result" })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole("button", { name: /apply/i })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("simulation.png") });
  await page.getByRole("button", { name: "New scenario", exact: true }).click();
  await page.reload();
  expect(await snapshot()).toEqual(operational);
  expect(await history()).toEqual(ledger);
  await transition("Complete event");
  expect((await snapshot()).event.status).toBe("COMPLETED");
  await expect(page.getByLabel("Event name", { exact: true })).toBeDisabled();
  await transition("Archive event");
  await expect(page).toHaveURL(/\/events$/);
  const archived = await snapshot();
  expect(archived.event.status).toBe("ARCHIVED");
  await page.getByRole("button", { name: "Archived 1", exact: true }).click();
  await expect(page.getByRole("link", { name: "Open event" })).toHaveAttribute("href", `${root}/overview`);
  const other = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const foreign = await other.newPage();
    await signUp(foreign, "manual-foreign");
    await foreign.goto(`${root}/history`);
    await expect(foreign.getByText("Event not found", { exact: true })).toBeVisible();
  } finally { await other.close(); }
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.goto(`${root}/history`);
  await enterLogin(page, email);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "History", exact: true })).toBeVisible();
  expect(await snapshot()).toEqual(archived);
});

async function scheduleFixture(request: APIRequestContext, headers: Record<string, string>, name: string,
  slots: readonly (readonly [string, string, string, string])[], status: "DRAFT" | "READY" | "LIVE" | "COMPLETED" | "ARCHIVED") {
  const root = await makeEvent(request, headers, {
    name, venue: { name: "Tel Aviv" },
    resources: ["A", "B"].map(letter => ({ name: `Room ${letter}`, code: `ROOM-${letter}`, kind: "ROOM", capacity: 100 })),
    activities: slots.map(([title, start, end], index) => ({ title, code: `SLOT-${index}`,
      duration_minutes: (Date.parse(at(end)) - Date.parse(at(start))) / 60_000 })),
  });
  const before = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  let version = before.event.version;
  for (const [title, start, end, room] of slots) {
    const activity = before.activities.find(row => row.title === title)!;
    const edited = await request.patch(`/api/v1${root}/activities/${activity.id}`, {
      headers: { ...headers, "If-Match": String(version) }, data: {
        room_id: before.resources.find(row => row.name === `Room ${room}`)?.id,
        starts_at: at(start), ends_at: at(end),
      },
    });
    expect(edited.ok(), await edited.text()).toBe(true);
    version++;
  }
  if (["READY", "LIVE", "COMPLETED"].includes(status)) {
    const validation = await request.post(`/api/v1${root}/activities/validate`, { headers });
    expect(validation.ok(), await validation.text()).toBe(true);
    expect((await validation.json()).feasible).toBe(true);
  }
  const transitions = status === "LIVE" ? ["activate"] : status === "COMPLETED" ? ["activate", "complete"] : status === "ARCHIVED" ? ["archive"] : [];
  for (const transition of transitions) {
    const result = await request.post(`/api/v1${root}/${transition}`, { headers: { ...headers, "If-Match": String(version) } });
    expect(result.ok(), await result.text()).toBe(true);
    version++;
  }
  return root;
}

test("R5-003B/C/D five-status portfolio filters, foreign exclusion and loading error recovery", async ({ page, request }, info) => {
  const headers = await manager(page, request, "qa5-portfolio");
  const slots = [["Opening", "10:00", "11:00", "A"], ["Workshop", "11:00", "12:00", "B"], ["Close", "12:00", "13:00", "A"]] as const;
  const fixtures = [["Alpha Draft", "DRAFT", 0], ["Alpha Ready", "READY", 2], ["Beta Live", "LIVE", 3],
    ["Gamma Completed", "COMPLETED", 1], ["Delta Archived", "ARCHIVED", 2]] as const;
  for (const [name, status, count] of fixtures) await scheduleFixture(request, headers, name, slots.slice(0, count), status);
  const foreign = await request.post("/api/v1/auth/register", { data: {
    full_name: "QA 5 Other Owner", email: `qa5-foreign-${crypto.randomUUID()}@example.com`, password, password_confirmation: password,
  } });
  expect(foreign.status()).toBe(201);
  await makeEvent(request, { Authorization: `Bearer ${(await foreign.json()).access_token}` }, { name: "Private B Conference" });
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/v1/events", async route => {
    await delayed;
    await route.fulfill({ status: 503, json: { detail: "Portfolio is temporarily unavailable" } });
  }, { times: 2 });
  await page.goto("/events");
  await expect(page.getByRole("status", { name: "Loading events" })).toBeVisible();
  release();
  await expect(page.getByText("Portfolio is temporarily unavailable")).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(5);
  for (const [name, status, count] of fixtures) {
    await page.getByRole("button", { name: new RegExp(`^${status} 1$`, "i") }).click();
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText(name);
    await expect(cards.first()).toContainText(`${count} ${count === 1 ? "activity" : "activities"}`);
  }
  const search = page.getByRole("textbox", { name: "Search events" });
  await page.getByRole("button", { name: "All 5" }).click();
  for (const term of ["alpha", "ALPHA"]) {
    await search.fill(term);
    await expect(cards).toHaveCount(2);
  }
  await page.getByRole("button", { name: "Ready 1" }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Alpha Ready");
  await page.getByRole("button", { name: "All 5" }).click();
  await search.fill("Beta");
  await expect(cards).toHaveCount(1);
  for (const term of ["no-such-event", "Private B Conference"]) {
    await search.fill(term);
    await expect(page.getByRole("heading", { name: "No matching events" })).toBeVisible();
  }
  await search.clear();
  await expect(cards).toHaveCount(5);
  await page.screenshot({ path: info.outputPath("five-status-portfolio.png"), fullPage: true });
  const archived = page.getByRole("article", { name: "Delta Archived" });
  const href = await archived.getByRole("link", { name: "Open event" }).getAttribute("href");
  await archived.getByRole("link", { name: "Open event" }).click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await expect(page.getByRole("heading", { name: "Delta Archived" })).toBeVisible();
});

test("R5-003C an active portfolio filter reflects archive, rename and completion in another tab", async ({ page, request }) => {
  const headers = await manager(page, request, "qa5-portfolio-refresh");
  const archived = await makeEvent(request, headers, { name: "Summit Archived Candidate" });
  const renamed = await makeEvent(request, headers, { name: "Summit Rename Candidate" });
  const completed = await scheduleFixture(request, headers, "Summit Complete Candidate", [["Opening", "10:00", "11:00", "A"]], "LIVE");
  await page.goto("/events");
  const search = page.getByRole("textbox", { name: "Search events" });
  const cards = page.getByRole("article");
  await search.fill("summit");
  await expect(cards).toHaveCount(3);
  const opened = page.waitForEvent("popup");
  await page.evaluate(url => window.open(url), `${archived}/settings`);
  const editor = await opened;

  async function returnToPortfolio() {
    await page.bringToFront();
    // Chromium headless can keep both tabs visible. Dispatch the browser's visibility event.
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect(search).toHaveValue("summit");
  }

  await editor.getByRole("button", { name: "Archive event", exact: true }).click();
  await editor.getByRole("dialog").getByRole("button", { name: "Archive event", exact: true }).click();
  await expect(editor).toHaveURL(/\/events$/);
  await returnToPortfolio();
  await page.getByRole("button", { name: "Archived 1" }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Summit Archived Candidate");

  await editor.goto(`${renamed}/settings`);
  await editor.getByRole("textbox", { name: "Event name" }).fill("Conference Renamed");
  await editor.getByRole("button", { name: "Save event details" }).click();
  await expect(editor.getByText("Event details saved")).toBeVisible();
  await returnToPortfolio();
  await page.getByRole("button", { name: "All 3" }).click();
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: "Summit Rename Candidate" })).toHaveCount(0);

  await editor.goto(`${completed}/settings`);
  await editor.getByRole("button", { name: "Complete event", exact: true }).click();
  await editor.getByRole("dialog").getByRole("button", { name: "Complete event", exact: true }).click();
  await expect(editor.getByText("Event completed")).toBeVisible();
  await returnToPortfolio();
  await page.getByRole("button", { name: "Completed 1" }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Summit Complete Candidate");
});

test("R5-014B rendered form, error, button and filter text meet basic contrast", async ({ page, request }) => {
  await page.goto("/register");
  const submit = page.getByRole("button", { name: "Create account" });
  await submit.click();
  const targets = [page.getByRole("heading", { name: "Create your account" }), submit, page.locator(".field-error").first()];

  async function assertContrast(controls: typeof targets) {
    for (const control of controls) {
      await expect(control).toBeVisible();
      const ratio = await control.evaluate((element) => {
        const read = (color: string) => color.match(/[\d.]+/g)!.map(Number);
        const foreground = read(getComputedStyle(element).color);
        let background = [0, 0, 0, 0];
        for (let layer: Element | null = element; layer; layer = layer.parentElement) {
          background = read(getComputedStyle(layer).backgroundColor);
          if (background.length === 3) break;
        }
        if (foreground.length !== 3 || background.length !== 3) throw new Error("Contrast sample needs opaque colors");
        const luminance = (rgb: number[]) => rgb.map(channel => channel / 255).map(channel =>
          channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
          .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
        const light = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
        return (light[0] + 0.05) / (light[1] + 0.05);
      });
      expect(ratio, await control.innerText()).toBeGreaterThanOrEqual(4.5);
    }
  }

  await assertContrast(targets);
  const headers = await manager(page, request, "qa5-contrast");
  await makeEvent(request, headers);
  await page.goto("/events");
  const activeFilter = page.getByRole("button", { name: "All 1" });
  await expect(activeFilter).toHaveAttribute("aria-pressed", "true");
  await assertContrast([activeFilter, activeFilter.locator("span"), page.getByRole("link", { name: "Open event" })]);
});

test("R5-014B keyboard-only primary navigation, form submission and archive focus", async ({ page, request, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  async function tabTo(control: Locator, direction: "Tab" | "Shift+Tab" = "Tab") {
    await expect(control).toBeVisible();
    const visited: string[] = [];
    for (let tab = 0; tab < 55; tab++) {
      if (await control.evaluate(element => document.activeElement === element)) return;
      // WebKit's default full-link keyboard navigation uses Option+Tab.
      await page.keyboard.press(browserName === "webkit" ? `Alt+${direction}` : direction);
      visited.push(await page.evaluate(() => {
        const focused = document.activeElement;
        return focused?.getAttribute("aria-label") ?? focused?.getAttribute("title") ?? focused?.tagName ?? "none";
      }));
    }
    await expect(control, `Tab order: ${visited.join(" → ")}`).toBeFocused();
  }

  async function activate(control: Locator, direction: "Tab" | "Shift+Tab" = "Tab") {
    await tabTo(control, direction);
    await expect(control).toBeFocused();
    await page.keyboard.press("Enter");
  }

  async function type(control: Locator, value: string, replace = false) {
    await tabTo(control);
    if (replace) await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText(value);
  }

  await activate(page.getByRole("link", { name: "Get started", exact: true }).first());
  await type(page.getByLabel("Full name", { exact: true }), "Keyboard QA Reviewer");
  await type(page.getByLabel("Email address", { exact: true }), `qa5-keys-${crypto.randomUUID()}@example.com`);
  await type(page.getByLabel("Password", { exact: true }), password);
  await type(page.getByLabel("Confirm password", { exact: true }), password);
  const reply = page.waitForResponse(response => response.url().endsWith("/auth/register") && response.request().method() === "POST");
  await activate(page.getByRole("button", { name: "Create account", exact: true }));
  const registration = await reply;
  expect(registration.status(), await registration.text()).toBe(201);
  const headers = { Authorization: `Bearer ${(await registration.json()).access_token}` };
  await activate(page.getByRole("link", { name: "Create your first event", exact: true }));
  await activate(page.getByRole("button", { name: /Create manually/ }));
  const name = "Keyboard QA Workshop";
  await type(page.getByRole("textbox", { name: "Event name", exact: true }), name);
  await type(page.getByLabel("Start in event time zone", { exact: true }), "2027-05-20 09:00");
  await type(page.getByLabel("End in event time zone", { exact: true }), "2027-05-20 17:00");
  await activate(page.getByRole("button", { name: "Save draft", exact: true }));
  const workspace = page.getByRole("navigation", { name: "Event workspace" });
  await activate(workspace.getByRole("link", { name: "Overview", exact: true }));
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await activate(page.getByRole("link", { name: "Continue planning", exact: true }));
  await expect(page).toHaveURL(/\/schedule$/);
  await activate(workspace.getByRole("link", { name: "Settings", exact: true }), "Shift+Tab");
  await type(page.getByRole("textbox", { name: "Event name", exact: true }), `${name} Revised`, true);
  await activate(page.getByRole("button", { name: "Save event details", exact: true }));
  await expect(page.getByText("Event details saved")).toBeVisible();
  const root = new URL(page.url()).pathname.replace(/\/settings$/, "");
  const prior = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  expect(prior.event.name).toBe(`${name} Revised`);
  const archive = page.getByRole("button", { name: "Archive event", exact: true });
  await activate(archive);
  await expect(page.getByRole("dialog", { name: "Archive event?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(archive).toBeFocused();
  expect(await api<EventSnapshot>(request, `${root}/snapshot`, headers)).toEqual(prior);
  await activate(workspace.getByRole("link", { name: "History", exact: true }), "Shift+Tab");
  const origin = page.getByRole("combobox", { name: "Origin", exact: true });
  await tabTo(origin);
  await page.keyboard.press("ArrowDown");
  await expect(origin).toHaveValue("manual");
  await expect(page.getByRole("list", { name: "Audit history" }).getByRole("button")).toHaveCount(1);
});

test("R5-006C a failed first snapshot recovers to the correct empty overview", async ({ page, request }, info) => {
  const headers = await manager(page, request, "qa5-overview-unavailable");
  const root = await makeEvent(request, headers, { name: "Empty Recovery Workshop" });
  const original = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  let resume!: () => void;
  const paused = new Promise<void>(resolve => { resume = resolve; });
  await page.route(`**/api/v1${root}/snapshot`, async route => {
    await paused;
    await route.fulfill({ status: 503, json: { detail: "The event snapshot is temporarily unavailable" } });
  }, { times: 2 });
  await page.goto(`${root}/overview`);
  await expect(page.getByRole("status").filter({ hasText: "Loading your event" })).toBeVisible();
  resume();
  await expect(page.getByText("The event snapshot is temporarily unavailable")).toBeVisible();
  await expect(page.getByRole("heading", { name: original.event.name })).toHaveCount(0);
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" }).locator('[aria-current="page"]');
  await expect(breadcrumb).toHaveText("Overview");
  expect(await breadcrumb.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("overview-snapshot-error.png"), fullPage: true });
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("heading", { name: original.event.name })).toBeVisible();
  await page.getByText("Setup checklist", { exact: true }).click();
  await expect(page.getByText("1 / 6 checks complete")).toBeVisible();
  await expect(page.getByRole("link", { name: "History", exact: true }).first()).toBeVisible();
  expect(await api<EventSnapshot>(request, `${root}/snapshot`, headers)).toEqual(original);
});

test("R5-009B invalid Settings fields are announced without a write", async ({ page, request }) => {
  const headers = await manager(page, request, "qa5-settings-invalid");
  const root = await makeEvent(request, headers);
  const original = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  const originalHistory = await api<AuditEvent[]>(request, `${root}/history`, headers);
  let writes = 0;
  page.on("request", sent => {
    if (sent.method() === "PATCH" && new URL(sent.url()).pathname === `/api/v1${root}`) writes++;
  });
  await page.goto(`${root}/settings`);
  const form = page.getByRole("button", { name: "Save event details" });
  const name = page.getByRole("textbox", { name: /^Event name/ });
  const timeZone = page.getByRole("combobox", { name: /^Time zone/ });
  const end = page.getByRole("textbox", { name: /^End in event time zone/ });
  const attendance = page.getByRole("spinbutton", { name: /^Expected attendance/ });
  for (const [field, invalid, restored] of [
    [name, "   ", original.event.name],
    [timeZone, "Wrong/Zone", original.event.timezone],
    [end, "2027-05-20 08:00", "2027-05-20 17:00"],
    [attendance, "-1", ""],
  ] as const) {
    await field.fill(invalid);
    await form.click();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toBeFocused();
    await field.fill(restored);
  }
  expect(writes).toBe(0);
  expect(await api<EventSnapshot>(request, `${root}/snapshot`, headers)).toEqual(original);
  expect(await api<AuditEvent[]>(request, `${root}/history`, headers)).toEqual(originalHistory);
});

test("R5-008B/009E an open archive confirmation cannot overwrite a newer Settings edit", async ({ page, context, request }) => {
  const headers = await manager(page, request, "qa5-stale-archive");
  const root = await makeEvent(request, headers);
  const editor = await context.newPage();
  await editor.addInitScript(token => sessionStorage.setItem("missionflow_token", token), headers.Authorization.slice(7));
  await Promise.all([page.goto(`${root}/settings`), editor.goto(`${root}/settings`)]);
  await page.getByRole("button", { name: "Archive event", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Archive event?" });
  await expect(dialog).toBeVisible();
  await editor.getByLabel("Venue", { exact: true }).fill("Herzliya");
  await editor.getByRole("button", { name: "Save event details" }).click();
  await expect(editor.getByText("Event details saved")).toBeVisible();
  const afterEdit = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  const ledger = await api<AuditEvent[]>(request, `${root}/history`, headers);
  const unversioned = await request.post(`/api/v1${root}/archive`, { headers });
  expect(unversioned.status()).toBe(428);
  const response = page.waitForResponse(reply => reply.url().endsWith(`${root}/archive`) && reply.request().method() === "POST");
  await dialog.getByRole("button", { name: "Archive event", exact: true }).click();
  expect((await response).status()).toBe(409);
  await expect(dialog.getByRole("button", { name: "Review latest version" })).toBeVisible();
  await expect(page.getByText("Event archived", { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Review latest version" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Venue", { exact: true })).toHaveValue("Herzliya");
  expect(await api<EventSnapshot>(request, `${root}/snapshot`, headers)).toEqual(afterEdit);
  expect(await api<AuditEvent[]>(request, `${root}/history`, headers)).toEqual(ledger);
});

test.describe("Independent browser and event time zones", () => {
test.use({ timezoneId: "America/New_York" });
test("R5-007A/B/D/014A LIVE workspace clock respects half-open intervals and event zone", async ({ page, request }, info) => {
  const headers = await manager(page, request, "qa5-clock");
  const slots = [["Finished", "09:00", "10:00", "A"], ["Ends Now", "10:00", "11:00", "A"],
    ["Starts Now", "11:00", "11:30", "A"], ["In Progress", "10:30", "11:30", "B"],
    ["Later", "12:00", "13:00", "A"], ["Evening", "15:00", "16:00", "B"],
    ["Cancelled QA slot", "13:00", "14:00", "A"]] as const;
  const root = await scheduleFixture(request, headers, "QA5 Live Dashboard", slots, "LIVE");
  const populated = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  const cancelled = populated.activities.find(row => row.title === "Cancelled QA slot")!;
  const updated = await request.patch(`/api/v1${root}/activities/${cancelled.id}`, {
    headers: { ...headers, "If-Match": String(populated.event.version) }, data: { status: "CANCELLED" },
  });
  expect(updated.ok(), await updated.text()).toBe(true);
  const readSnapshot = () => api<EventSnapshot>(request, `${root}/snapshot`, headers);
  async function report(state: "open" | "missing" | "resolved" | "options" | "cancelled") {
    const created = await request.post(`/api/v1${root}/incidents`, {
      headers, data: { raw_text: `Clock fixture ${state} speaker delay.` },
    });
    expect(created.status(), await created.text()).toBe(201);
    const incident = `/api/v1/incidents/${(await created.json()).id}`;
    if (state === "open") return;
    if (state === "cancelled") {
      expect((await request.post(`${incident}/cancel`, { headers })).ok()).toBe(true);
      return;
    }
    const interpretation = await request.post(`${incident}/interpret`, { headers });
    expect(interpretation.ok(), await interpretation.text()).toBe(true);
    const analyzed = (await interpretation.json()).incident;
    if (state === "missing") {
      expect(analyzed.status).toBe("NEEDS_CLARIFICATION");
      return;
    }
    const reviewed = await request.post(`${incident}/confirm`, { headers, data: {
      base_version: analyzed.interpretation_version, facts: analyzed.interpretation,
    } });
    expect(reviewed.ok(), await reviewed.text()).toBe(true);
    const recovery = await request.post(`${incident}/generate`, { headers });
    expect(recovery.ok(), await recovery.text()).toBe(true);
    const { proposals } = await recovery.json();
    expect(proposals[0].validation.feasible).toBe(true);
    if (state === "resolved") {
      const approved = await request.post(`/api/v1/proposals/${proposals[0].id}/approve`, {
        headers, data: { base_version: proposals[0].base_version },
      });
      expect(approved.ok(), await approved.text()).toBe(true);
      const recovered = await readSnapshot();
      const remainingRules = { ...recovered.planning_rules, constraints: [] };
      const removeExpiredDelay = await request.patch(`/api/v1${root}/planning-rules`, {
        headers: { ...headers, "If-Match": String(recovered.event.version) }, data: remainingRules,
      });
      expect(removeExpiredDelay.ok(), await removeExpiredDelay.text()).toBe(true);
      const event = await readSnapshot();
      const evening = event.activities.find(row => row.title === "Evening")!;
      const corrected = await request.patch(`/api/v1${root}/activities/${evening.id}`, {
        headers: { ...headers, "If-Match": String(event.event.version) },
        data: { starts_at: at("15:00"), ends_at: at("16:00"), room_id: event.resources.find(row => row.name === "Room B")!.id },
      });
      expect(corrected.ok(), await corrected.text()).toBe(true);
    }
  }
  for (const state of ["open", "missing", "resolved", "cancelled", "options"] as const) await report(state);
  const reports = await api<{ status: string }[]>(request, `${root}/incidents`, headers);
  expect(reports.map(row => row.status).sort()).toEqual(["CANCELLED", "NEEDS_CLARIFICATION", "OPEN", "OPTIONS_READY", "RESOLVED"]);
  const before = await readSnapshot();
  expect(before.event.activity_count).toBe(7);
  for (const [clock, active, upcoming, first] of [
    ["08:30", 0, 6, "Finished"], ["11:00", 2, 2, "Later"], ["11:30", 0, 2, "Later"], ["12:00", 1, 1, "Evening"], ["17:00", 0, 0, ""],
  ] as const) {
    await page.clock.setFixedTime(new Date(at(clock)));
    await page.goto(`${root}/overview`);
    await expect(page.getByRole("heading", { name: "QA5 Live Dashboard" })).toBeVisible();
    const panel = page.getByRole("region", { name: "Live schedule" });
    await expect(panel.getByLabel(`${active} ${active === 1 ? "activity" : "activities"} in progress`)).toBeVisible();
    await expect(panel.getByLabel(`${upcoming} ${upcoming === 1 ? "activity" : "activities"} upcoming`)).toBeVisible();
    if (first) await expect(panel.getByRole("link", { name: new RegExp(first) })).toBeVisible();
    else await expect(panel.getByText("No upcoming activities")).toBeVisible();
    await expect(panel.getByText("Cancelled QA slot", { exact: true })).toHaveCount(0);
    const metrics = page.getByRole("list", { name: "Event counts" });
    await expect(metrics.getByRole("link", { name: /Scheduled activities\s*6/ })).toBeVisible();
    await expect(metrics.getByRole("link", { name: /Open incidents\s*3/ })).toBeVisible();
    if (clock === "11:00") {
      await expect(panel.getByRole("link", { name: /Later.*12:00/ })).toBeVisible();
      await expect(panel.getByRole("link", { name: /Ends Now|Finished/ })).toHaveCount(0);
      await page.screenshot({ path: info.outputPath("overview-live-at-1100.png") });
    }
  }
  expect(await readSnapshot()).toEqual(before);
  await page.getByRole("link", { name: "Report incident", exact: true }).click();
  await expect(page.getByLabel("What happened?")).toBeEmpty();
  await page.getByRole("link", { name: "Back to incidents" }).click();
  expect(await api<unknown[]>(request, `${root}/incidents`, headers)).toEqual(reports);
});

test("R5-007B a session on the next event-local day is upcoming even when its clock time is earlier", async ({ page, request }) => {
  const headers = await manager(page, request, "qa5-overnight");
  const root = await makeEvent(request, headers, {
    name: "QA5 Overnight Dashboard", ends_at: "2027-05-21T17:00:00+03:00",
    resources: [{ code: "ROOM", name: "Main Room", kind: "ROOM", capacity: 100 }],
    activities: [{ code: "NEXT", title: "Next morning session", duration_minutes: 60 }],
  });
  const draft = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  const assigned = await request.patch(`/api/v1${root}/activities/${draft.activities[0].id}`, {
    headers: { ...headers, "If-Match": "1" }, data: {
      room_id: draft.resources[0].id, starts_at: "2027-05-21T09:00:00+03:00", ends_at: "2027-05-21T10:00:00+03:00",
    },
  });
  expect(assigned.ok(), await assigned.text()).toBe(true);
  const valid = await request.post(`/api/v1${root}/activities/validate`, { headers });
  expect((await valid.json()).feasible).toBe(true);
  const live = await request.post(`/api/v1${root}/activate`, { headers: { ...headers, "If-Match": "2" } });
  expect(live.ok(), await live.text()).toBe(true);
  await page.clock.setFixedTime(new Date("2027-05-20T23:30:00+03:00"));
  await page.goto(`${root}/overview`);
  const panel = page.getByRole("region", { name: "Live schedule" });
  await expect(panel.getByLabel("1 activity upcoming")).toBeVisible();
  await expect(panel.getByRole("link", { name: /Next morning session.*Fri, May 21.*09:00/ })).toBeVisible();
});
});

test("R5-018A interactive AI creation retains the confirmed structure and a human edit through activation", async ({ page, request }, info) => {
  test.setTimeout(160_000);
  const { headers } = await signUp(page, "ai-journey");
  await page.getByRole("link", { name: "Create your first event" }).click();
  await page.getByRole("button", { name: /Create with AI/ }).click();
  await page.getByLabel("Event brief").fill(
    "Create Q5 AI Journey on May 20, 2027, from 09:00 to 17:00 in Tel Aviv, Asia/Jerusalem. " +
    "Room A has a projector and Wi-Fi but capacity is unknown. Room B has 100 seats, a projector and Wi-Fi. " +
    "Technician A and Technician B are AV technicians. We have two Portable Projector units. " +
    "Opening is 60 minutes for 80 attendees, Workshop is 60 minutes for 40. Opening must finish before Workshop. " +
    "Each needs one technician and one Portable Projector. Let the planner choose times and rooms.",
  );
  await page.getByRole("button", { name: "Generate event draft" }).click();
  await expect(page.getByText("What is the seating capacity of Room A?", { exact: true })).toBeVisible();
  await page.locator("details.event-description summary").click();
  await page.getByLabel("Event description").fill("Reviewed by the event owner.");
  await page.getByLabel("Clarification answers").fill("Room A has 100 seats.");
  await page.getByRole("button", { name: "Update AI draft" }).click();
  await expect(page.getByText("What is the seating capacity of Room A?", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Event description")).toHaveValue("Reviewed by the event owner.");
  expect(await api(request, "/events", headers)).toEqual([]);
  await page.screenshot({ path: info.outputPath("ai-draft-reviewed.png") });
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  await next.click();
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  await next.click();
  await next.click();
  const created = page.waitForResponse(res => res.url().endsWith("/api/v1/events") && res.request().method() === "POST");
  await page.getByRole("button", { name: "Create draft" }).click();
  const response = await created;
  expect(response.status(), await response.text()).toBe(201);
  const root = `/events/${(await response.json()).id}`;
  const snapshot = () => api<EventSnapshot>(request, `${root}/snapshot`, headers);
  const initial = await snapshot();
  expect(initial.resources).toHaveLength(5);
  expect(initial.activities).toHaveLength(2);
  expect(initial.planning_rules?.dependencies).toHaveLength(1);
  expect(initial.event.description).toBe("Reviewed by the event owner.");
  await page.goto(`${root}/schedule`);
  await page.getByRole("button", { name: "AI Planner", exact: true }).click();
  await page.getByLabel("Scheduling preferences").fill("Choose legal times and rooms from the confirmed event availability.");
  await page.getByRole("button", { name: "Generate preview" }).click();
  await expect(page.getByRole("button", { name: "Apply schedule" })).toBeEnabled();
  expect(await snapshot()).toEqual(initial);
  await page.getByRole("button", { name: "Apply schedule" }).click();
  await expect.poll(async () => (await snapshot()).event.version).toBe(2);
  await page.getByRole("button", { name: "Validate schedule" }).click();
  await expect.poll(async () => (await snapshot()).event.status).toBe("READY");
  await page.goto(`${root}/settings`);
  await page.getByRole("button", { name: "Activate event", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Activate event", exact: true }).click();
  await expect.poll(async () => (await snapshot()).event.status).toBe("LIVE");
  const nav = page.getByRole("navigation", { name: "Event workspace" });
  for (const route of ["Overview", "Schedule", "Resources", "Incidents", "Simulations", "History", "Settings"]) {
    await nav.getByRole("link", { name: route, exact: true }).click();
    await expect(nav.getByRole("link", { name: route, exact: true })).toHaveAttribute("aria-current", "page");
    await page.reload();
    await expect(nav.getByRole("link", { name: route, exact: true })).toHaveAttribute("aria-current", "page");
  }
  expect(await api<unknown[]>(request, "/events", headers)).toHaveLength(1);
  expect((await snapshot()).event.version).toBe(3);
});

test("R5-010E/011B/C/D/014D stale History request, foreign child and mobile navigation remain scoped", async ({ page, request }, info) => {
  const headers = await manager(page, request, "qa5-navigation");
  const alpha = await makeEvent(request, headers, { name: "QA Navigation Alpha" });
  const betaName = "כנס בדיקה · QA Navigation Beta with a long event name containing <script> as literal text";
  const beta = await makeEvent(request, headers, { name: betaName });
  const incident = await request.post(`/api/v1${alpha}/incidents`, {
    headers, data: { raw_text: "Scoped QA incident description" },
  });
  expect(incident.status()).toBe(201);
  const { id } = await incident.json();
  await page.goto(`${alpha}/schedule`);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByText("QA Navigation Alpha")).toBeVisible();
  let finish!: () => void;
  let intercepted!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const started = new Promise<void>(resolve => { intercepted = resolve; });
  await page.route(`**/api/v1${alpha}/history`, async route => {
    intercepted();
    await pending;
    await route.continue();
  });
  await page.getByRole("navigation", { name: "Event workspace" }).getByRole("link", { name: "History" }).click();
  await started;
  await expect(page.getByText("Loading audit history")).toBeVisible();
  await page.getByRole("combobox", { name: "Switch event" }).selectOption(beta.split("/").at(-1)!);
  await expect(page.getByRole("heading", { name: betaName })).toBeVisible();
  finish();
  await expect(page.getByRole("heading", { name: "QA Navigation Alpha" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: betaName, exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.dir || "ltr")).toBe("ltr");
  await page.goto(`${alpha}/incidents/${id}`);
  await expect(page.getByRole("heading", { name: "Review incident" })).toBeVisible();
  await page.evaluate(path => {
    history.pushState(history.state, "", path);
    window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }, `${beta}/incidents/${id}`);
  await expect(page.getByRole("heading", { name: "Incident unavailable" })).toBeVisible();
  await expect(page.getByText("Scoped QA incident description", { exact: true })).toHaveCount(0);
  await page.goto(`${alpha}/incidents/${id}`);
  await expect(page.getByRole("heading", { name: "Review incident" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Review incident" })).toBeVisible();

  await page.route(`**/api/v1${beta}/history`, route => route.fulfill({
    status: 503, json: { detail: "QA history temporarily unavailable" },
  }), { times: 2 });
  await page.goto(`${beta}/history`);
  await expect(page.getByText("QA history temporarily unavailable")).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("list", { name: "Audit history" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole("button", { name: "Open navigation", exact: true });
  await menu.focus();
  await page.keyboard.press("Enter");
  const workspaceMenu = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(workspaceMenu.getByRole("link", { name: "Settings", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  expect(await page.locator("html").evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath("history-mobile.png"), fullPage: true });
});

test("R5-007A/D-CODE LIVE polls through the interval boundary and discloses a failed refresh", async ({ page, request }, info) => {
  const headers = await manager(page, request, "qa5-clock-poll");
  const root = await scheduleFixture(request, headers, "QA5 Polling Dashboard", [
    ["Starts Now", "11:00", "11:30", "A"], ["In Progress", "10:30", "11:30", "B"],
    ["Later", "12:00", "13:00", "A"], ["Evening", "15:00", "16:00", "B"],
  ], "LIVE");
  await page.clock.install({ time: new Date(at("11:29")) });
  await page.goto(`${root}/overview`);
  const panel = page.getByRole("region", { name: "Live schedule" });
  await expect(panel.getByLabel("2 activities in progress")).toBeVisible();
  const nextSnapshot = page.waitForResponse(row => row.url().endsWith(`${root}/snapshot`));
  await page.clock.fastForward(61_000);
  expect((await nextSnapshot).ok()).toBe(true);
  await expect(panel.getByLabel("0 activities in progress")).toBeVisible();
  await expect(panel.getByLabel("2 activities upcoming")).toBeVisible();
  const failure = page.waitForResponse(row => row.url().endsWith(`${root}/snapshot`) && row.status() === 503);
  await page.route(`**/api/v1${root}/snapshot`, route => route.fulfill({
    status: 503, json: { detail: "QA refresh unavailable" },
  }), { times: 2 });
  await page.clock.fastForward(30 * 60_000);
  await failure;
  await expect(panel.getByLabel("1 activity in progress")).toBeVisible();
  const stale = page.getByText(/The last loaded version is shown/);
  await expect(stale).toBeVisible();
  await page.screenshot({ path: info.outputPath("live-refresh-stale.png") });
  await page.getByRole("button", { name: "Retry event refresh" }).click();
  await expect(stale).toBeHidden();
  expect(page.url()).toContain(`${root}/overview`);
});

test("R5-010C/D History date filters use event-local days and do not alter the ledger", async ({ page, request }, info) => {
  const headers = await manager(page, request, "qa5-audit-midnight");
  const root = await makeEvent(request, headers, { name: "QA Audit Midnight" });
  for (const [version, description] of [[1, "Last edit on local May 20"], [2, "First edit on local May 21"]] as const) {
    const saved = await request.patch(`/api/v1${root}`, { headers: { ...headers, "If-Match": String(version) }, data: { description } });
    expect(saved.ok(), await saved.text()).toBe(true);
  }
  const ledger = () => api<AuditEvent[]>(request, `${root}/history`, headers);
  const initial = await ledger();
  expect(initial.map(row => row.new_version)).toEqual([3, 2, 1]);
  const updates = [
    [initial[0].id, "2027-05-20 21:05:00"],
    [initial[1].id, "2027-05-20 20:55:00"],
  ];
  await isolatedDatabaseFixture([
    "import json",
    "with sqlite3.connect(database.resolve().as_uri() + '?mode=rw', uri=True) as connection:",
    "    for audit_id, stamp in json.loads(sys.argv[3]):",
    "        result = connection.execute('UPDATE audit_events SET created_at=? WHERE id=? AND event_id=?', (stamp, audit_id, sys.argv[2]))",
    "        assert result.rowcount == 1",
  ].join("\n"), root.split("/").at(-1)!, JSON.stringify(updates));
  const stamped = await ledger();
  expect(stamped.map(row => row.id)).toEqual(initial.map(row => row.id));
  await page.goto(`${root}/history`);
  await page.getByRole("combobox", { name: "Origin", exact: true }).selectOption("settings");
  for (const [localDate, expectedClock, expectedId] of [
    ["2027-05-20", "23:55", stamped[1].id], ["2027-05-21", "00:05", stamped[0].id],
  ]) {
    await page.getByLabel("Date", { exact: true }).fill(localDate);
    const rows = page.getByRole("list", { name: "Audit history" }).getByRole("button");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(expectedClock);
    await rows.first().click();
    await expect(page).toHaveURL(new RegExp(`audit=${expectedId}$`));
    const drawer = page.getByRole("dialog", { name: "Audit details" });
    await expect(drawer).toContainText(expectedClock);
    await drawer.getByRole("button", { name: "Close", exact: true }).click();
    await expect(drawer).toHaveCount(0);
    await expect(rows.first()).toBeFocused();
  }
  await page.getByLabel("Date", { exact: true }).fill("2027-05-22");
  await expect(page.getByRole("heading", { name: "No matching changes" })).toBeVisible();
  await page.getByLabel("Date", { exact: true }).clear();
  await expect(page.getByRole("list", { name: "Audit history" }).getByRole("button")).toHaveCount(2);
  expect((await request.delete(`/api/v1${root}/history/${stamped[0].id}`, { headers })).status()).toBe(404);
  expect(await ledger()).toEqual(stamped);
  await page.screenshot({ path: info.outputPath("history-date-filters.png") });
});

test("R5-005A/B/006A/B Overview separates scheduled placement, required assignments and current validation", async ({ page, request }, info) => {
  const headers = await manager(page, request, "qa5-readiness");
  const root = await makeEvent(request, headers, { name: "QA5 Readiness Overview" });
  const snapshot = () => api<EventSnapshot>(request, `${root}/snapshot`, headers);
  const open = async () => {
    await page.goto(`${root}/overview`);
    await page.getByText("Setup checklist", { exact: true }).click();
    return page.getByRole("region", { name: "Event readiness" });
  };
  let panel = await open();
  await expect(panel.getByText("1 / 6 checks complete")).toBeVisible();
  await expect(panel.getByRole("link", { name: "Rooms configured, pending" })).toHaveAttribute("href", `${root}/resources`);
  const resources = [
    { code: "ROOM-A", name: "Room A", kind: "ROOM", capacity: 100 },
    { code: "TECH-A", name: "Technician A", kind: "STAFF", metadata: { roles: ["AV technician"] } },
    { code: "PROJ", name: "Portable Projector", kind: "EQUIPMENT", quantity: 1, capabilities: ["Portable Projector"] },
  ];
  let version = 1;
  for (const data of resources) {
    const saved = await request.post(`/api/v1${root}/resources`, { headers: { ...headers, "If-Match": String(version) }, data });
    expect(saved.status(), await saved.text()).toBe(201);
    version++;
  }
  panel = await open();
  await expect(panel.getByText("2 / 6 checks complete")).toBeVisible();
  const inventory = (await snapshot()).resources;
  const created = await request.post(`/api/v1${root}/activities`, {
    headers: { ...headers, "If-Match": String(version) }, data: {
      code: "OPEN", title: "Opening", expected_attendance: 80, starts_at: at("10:00"), ends_at: at("11:00"),
      room_id: inventory.find(item => item.kind === "ROOM")!.id, resource_requirements: [
        { kind: "STAFF", role: "AV technician", units: 1 },
        { kind: "EQUIPMENT", capability: "Portable Projector", units: 1 },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const activity = (await created.json()).id;
  panel = await open();
  await expect(panel.getByText("4 / 6 checks complete")).toBeVisible();
  await expect(panel.getByRole("link", { name: "Times and rooms assigned, complete" })).toBeVisible();
  await panel.getByRole("link", { name: "Required staff and equipment assigned, pending" }).click();
  await expect(page).toHaveURL(/\/schedule$/);
  expect((await snapshot()).validation.violations.map(row => row.code)).toEqual(expect.arrayContaining(["UNASSIGNED_STAFF", "UNASSIGNED_EQUIPMENT"]));
  await page.goto(`${root}/schedule?activity=${activity}`);
  const editor = page.getByRole("dialog");
  await editor.getByText(/Assigned staff and equipment/).click();
  await editor.getByLabel("Technician A", { exact: true }).check();
  await editor.getByLabel("Portable Projector", { exact: true }).check();
  await editor.getByRole("button", { name: "Save activity" }).click();
  await expect(editor).toHaveCount(0);
  panel = await open();
  await expect(panel.getByText("5 / 6 checks complete")).toBeVisible();
  await expect(panel.getByRole("link", { name: "Schedule validated, pending" })).toBeVisible();
  await page.goto(`${root}/schedule`);
  await page.getByRole("button", { name: "Validate schedule" }).click();
  await expect.poll(async () => (await snapshot()).event.status).toBe("READY");
  panel = await open();
  await expect(panel.getByText("6 / 6 checks complete")).toBeVisible();
  await page.screenshot({ path: info.outputPath("overview-ready.png") });
});

test("R5-002E/003D unsafe return targets cannot leave the app and equal names navigate by event ID", async ({ page, request }) => {
  const email = `qa5-unsafe-return-${crypto.randomUUID()}@example.com`;
  const registered = await request.post("/api/v1/auth/register", {
    data: { email, full_name: "QA Return Route", password, password_confirmation: password },
  });
  expect(registered.status()).toBe(201);
  const headers = { Authorization: `Bearer ${(await registered.json()).access_token}` };
  const first = await makeEvent(request, headers, { name: "Duplicate QA Event", venue: { name: "Venue One" } });
  const second = await makeEvent(request, headers, { name: "Duplicate QA Event", venue: { name: "Venue Two" } });
  expect(first).not.toBe(second);
  await page.addInitScript(() => {
    if (location.pathname === "/login") {
      history.replaceState({ ...history.state, usr: { from: "//example.com/qa-return" } }, "", location.href);
    }
  });
  const external: string[] = [];
  await page.route("https://example.com/**", route => {
    external.push(route.request().url());
    return route.abort();
  });
  await page.goto("/login");
  await enterLogin(page, email);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/events$/);
  expect(external).toEqual([]);
  const one = page.getByRole("article", { name: "Duplicate QA Event" }).filter({ hasText: "Venue One" });
  const two = page.getByRole("article", { name: "Duplicate QA Event" }).filter({ hasText: "Venue Two" });
  await expect(one.getByRole("link", { name: "Open event" })).toHaveAttribute("href", `${first}/overview`);
  await expect(two.getByRole("link", { name: "Settings for Duplicate QA Event" })).toHaveAttribute("href", `${second}/settings`);
});

test("R5-009F/013C an archive service failure preserves the draft and retries only once", async ({ page, request }, info) => {
  const headers = await manager(page, request, "qa5-archive-failure");
  const root = await makeEvent(request, headers, { name: "QA Retry Archive" });
  const snapshot = () => api<EventSnapshot>(request, `${root}/snapshot`, headers);
  const before = await snapshot();
  await page.goto(`${root}/settings`);
  const archive = page.getByRole("button", { name: "Archive event", exact: true });
  await archive.click();
  const confirmation = page.getByRole("dialog", { name: "Archive event?" });
  await page.route(`**/api/v1${root}/archive`, route => route.fulfill({
    status: 503, json: { detail: "Archiving temporarily unavailable" },
  }), { times: 1 });
  const save = confirmation.getByRole("button", { name: "Archive event", exact: true });
  await save.click();
  await expect(confirmation.getByText("Archiving temporarily unavailable", { exact: true })).toBeVisible();
  await expect(save).toBeEnabled();
  expect(await snapshot()).toEqual(before);
  await page.screenshot({ path: info.outputPath("recoverable-archive-error.png") });
  await save.click();
  await expect(page).toHaveURL(/\/events$/);
  const archived = await snapshot();
  expect(archived.event.status).toBe("ARCHIVED");
  expect(archived.event.version).toBe(before.event.version + 1);
  expect((await api<AuditEvent[]>(request, `${root}/history`, headers)).filter(row => row.action === "EVENT_ARCHIVED")).toHaveLength(1);
});

test("R5-012A-CODE the real viewer account can read its fixture and cannot see manager write actions", async ({ page, request }) => {
  const headers = await manager(page, request, "qa5-viewer-browser");
  const identity = await api<{ id: string }>(request, "/auth/me", headers);
  const root = await makeEvent(request, headers, { name: "QA Viewer Fixture" });
  await isolatedDatabaseFixture([
    "with sqlite3.connect(database.resolve().as_uri() + '?mode=rw', uri=True) as connection:",
    "    result = connection.execute(\"UPDATE users SET role='VIEWER' WHERE id=? AND email LIKE 'qa5-viewer-browser-%@example.com'\", (sys.argv[2],))",
    "    assert result.rowcount == 1",
  ].join("\n"), identity.id);
  expect((await api<{ role: string }>(request, "/auth/me", headers)).role).toBe("VIEWER");
  await page.goto("/events/new");
  await expect(page).toHaveURL(/\/events$/);
  await expect(page.getByRole("link", { name: "New event", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Create Event", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Open event", exact: true }).click();
  await expect(page.getByRole("heading", { name: "QA Viewer Fixture" })).toBeVisible();
  for (const [section, action] of [["schedule", "AI Planner"], ["resources", "Add resource"],
    ["incidents", "Report incident"], ["simulations", "Review AI hypothesis"], ["settings", "Save event details"]]) {
    await page.goto(`${root}/${section}`);
    await expect(page.getByRole("button", { name: action, exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: action, exact: true })).toHaveCount(0);
  }
  await expect(page.getByLabel("Event name", { exact: true })).toBeDisabled();
  await page.goto(`${root}/history`);
  await expect(page.getByRole("list", { name: "Audit history" })).toBeVisible();
  expect((await api<EventSnapshot>(request, `${root}/snapshot`, headers)).event.version).toBe(1);
});

test("R5-004D/010B resource and activity drawers persist revisions, deletions and audit readback", async ({ page, request }, info) => {
  const headers = await manager(page, request, "qa5-resource-activity");
  const root = await makeEvent(request, headers, { name: "QA Activity and Resource Ledger" });
  const snapshot = () => api<EventSnapshot>(request, `${root}/snapshot`, headers);
  await page.goto(`${root}/resources`);
  await page.getByRole("button", { name: /Add room/i }).click();
  const resource = page.getByRole("dialog");
  await resource.getByLabel("Name", { exact: true }).fill("Unassigned Backup Hall");
  await resource.getByLabel("Capacity", { exact: true }).fill("50");
  await resource.getByRole("button", { name: "Save resource" }).click();
  await expect(resource.getByRole("heading", { name: "Unassigned Backup Hall" })).toBeVisible();
  await resource.getByRole("button", { name: "Edit resource" }).click();
  await resource.getByLabel("Capacity", { exact: true }).fill("70");
  await resource.getByRole("button", { name: "Save resource" }).click();
  await expect(resource.getByText("70 seats", { exact: true })).toBeVisible();
  expect((await snapshot()).event.version).toBe(3);
  await resource.getByRole("button", { name: "Edit resource" }).click();
  await resource.getByRole("button", { name: "Remove resource" }).click();
  await resource.getByRole("button", { name: "Confirm removal" }).click();
  await expect(resource).toHaveCount(0);
  await page.goto(`${root}/schedule`);
  await page.getByRole("button", { name: "Add activity", exact: true }).click();
  const activity = page.getByRole("dialog");
  await activity.getByLabel("Title", { exact: true }).fill("Unscheduled Backup Activity");
  await activity.getByLabel("Duration in minutes", { exact: true }).fill("45");
  await activity.getByRole("button", { name: "Add activity", exact: true }).click();
  await expect(activity).toHaveCount(0);
  const saved = (await snapshot()).activities[0];
  expect(saved.duration_minutes).toBe(45);
  expect(saved.starts_at).toBeNull();
  await page.goto("/events");
  await expect(page.getByRole("article", { name: "QA Activity and Resource Ledger" })).toContainText("1 activity");
  await page.goto(`${root}/schedule?activity=${saved.id}`);
  await activity.getByLabel("Title", { exact: true }).fill("Renamed Backup Activity");
  await activity.getByRole("button", { name: "Save activity" }).click();
  await expect(activity).toHaveCount(0);
  await page.goto(`${root}/schedule?activity=${saved.id}`);
  await activity.getByRole("button", { name: "Remove activity" }).click();
  await activity.getByRole("button", { name: "Confirm removal" }).click();
  await expect(activity).toHaveCount(0);
  const after = await snapshot();
  expect(after.activities).toEqual([]);
  expect(after.resources).toEqual([]);
  expect(after.event.version).toBe(7);
  const ledger = await api<AuditEvent[]>(request, `${root}/history`, headers);
  expect(ledger.map(row => row.action)).toEqual([
    "ACTIVITY_DELETED", "ACTIVITY_UPDATED", "ACTIVITY_CREATED", "RESOURCE_DELETED", "RESOURCE_UPDATED", "RESOURCE_CREATED", "EVENT_CREATED",
  ]);
  await page.goto(`${root}/history?audit=${ledger[4].id}`);
  const audit = page.getByRole("dialog", { name: "Audit details" });
  await expect(audit.getByRole("definition").filter({ hasText: /Before\s*50\s*After\s*70/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("resource-capacity-audit.png") });
});

test("R5-002B each invalid registration field is announced before any network submission", async ({ page }) => {
  await page.goto("/register");
  const email = `qa5-invalid-form-${crypto.randomUUID()}@example.com`;
  const valid = { name: "Registration QA", email, password, confirmation: password };
  const fields = {
    name: page.getByLabel("Full name", { exact: true }), email: page.getByLabel("Email address", { exact: true }),
    password: page.getByLabel("Password", { exact: true }), confirmation: page.getByLabel("Confirm password", { exact: true }),
  };
  const submitted: string[] = [];
  page.on("request", row => { if (row.url().endsWith("/auth/register") && row.method() === "POST") submitted.push(row.url()); });
  const cases = [
    ["name", ""], ["name", "   "], ["email", ""], ["email", "qa@"], ["password", ""],
    ["password", "p".repeat(11)], ["confirmation", ""], ["confirmation", "NotTheSamePassword123"],
  ] as const;
  for (const [field, invalid] of cases) {
    for (const key of Object.keys(fields) as (keyof typeof fields)[]) await fields[key].fill(key === field ? invalid : valid[key]);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(fields[field]).toHaveAttribute("aria-invalid", "true");
    expect(await fields[field].getAttribute("aria-describedby")).toBeTruthy();
  }
  expect(submitted).toEqual([]);
  expect(await page.evaluate(() => sessionStorage.getItem("missionflow_token"))).toBeNull();
});

test("R5-009C/011A editing a clock in UTC intentionally moves only that instant and legacy routes stay scoped", async ({ page, request }) => {
  const headers = await manager(page, request, "qa5-legacy-workspace");
  const root = await makeEvent(request, headers, { name: "QA Time Zone Changed Clock" });
  const original = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  const first = await api<AuditEvent[]>(request, `${root}/history`, headers);
  await page.goto(`/app${root}/settings`);
  await expect(page).toHaveURL(new RegExp(`${root}/settings$`));
  await page.getByLabel("Time zone", { exact: true }).fill("UTC");
  const begins = page.getByLabel("Start in event time zone", { exact: true });
  await expect(begins).toHaveValue("2027-05-20 06:00");
  await begins.fill("2027-05-20 06:30");
  await page.getByRole("button", { name: "Save event details" }).click();
  await expect(page.getByText("Event details saved")).toBeVisible();
  const after = await api<EventSnapshot>(request, `${root}/snapshot`, headers);
  expect(after.event.timezone).toBe("UTC");
  expect(Date.parse(after.event.starts_at) - Date.parse(original.event.starts_at)).toBe(30 * 60_000);
  expect(after.event.ends_at).toBe(original.event.ends_at);
  expect((await api<AuditEvent[]>(request, `${root}/history`, headers))[1]).toEqual(first[0]);
  await page.goto(`${root}/what-if`);
  await expect(page).toHaveURL(new RegExp(`${root}/simulations$`));
  await page.goto(`${root}/options`);
  await expect(page).toHaveURL(new RegExp(`${root}/incidents$`));
  await expect(page.getByRole("navigation", { name: "Event workspace" }).getByRole("link", { name: "Options", exact: true })).toHaveCount(0);
});

test("R5-004B/C/014B wizard validation and an explicit draft cancellation leave the portfolio empty", async ({ page, request }) => {
  const headers = await manager(page, request, "qa5-wizard-invalid");
  await page.goto("/events/new");
  await page.getByRole("button", { name: /Create manually/ }).click();
  const start = page.getByLabel("Start in event time zone", { exact: true });
  const end = page.getByLabel("End in event time zone", { exact: true });
  const name = page.getByRole("textbox", { name: "Event name", exact: true });
  const zone = page.getByLabel("Time zone", { exact: true });
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await name.fill("   ");
  await start.fill("2027-02-30 09:00");
  await end.fill("2027-05-20 17:00");
  await zone.fill("Asia/Jerusalem");
  await next.click();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(start).toHaveAttribute("aria-invalid", "true");
  await name.fill("QA Structural Wizard");
  await start.fill("2027-05-20 19:00");
  await next.click();
  await expect(end).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Choose an end time after the start time.")).toBeVisible();
  await start.fill("2027-05-20 09:00");
  await next.click();
  await page.getByRole("button", { name: "Add room", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("QA Test Room");
  const capacity = page.getByRole("spinbutton", { name: "Capacity", exact: true });
  await capacity.fill("0");
  await next.click();
  await expect(capacity).toHaveAttribute("aria-invalid", "true");
  expect(await api(request, "/events", headers)).toEqual([]);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your first event starts here" })).toBeVisible();
  await page.getByRole("link", { name: "Create your first event", exact: true }).click();
  await page.getByRole("button", { name: /Create with AI/ }).click();
  await page.getByLabel("Event brief").fill("Create Q5 Language Workshop.");
  await page.getByRole("button", { name: "Generate event draft", exact: true }).click();
  await expect(page.getByLabel("Clarification answers", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your first event starts here" })).toBeVisible();
  expect(await api(request, "/events", headers)).toEqual([]);
});

test("R5-011C a late LIVE snapshot cannot replace another event across workspace navigation and history", async ({ page, request }) => {
  const headers = await manager(page, request, "qa5-snapshot-switch");
  const alpha = await scheduleFixture(request, headers, "QA Live Alpha", [["Alpha only", "10:00", "11:00", "A"]], "LIVE");
  const beta = await makeEvent(request, headers, { name: "QA Draft Beta" });
  await page.clock.install({ time: new Date(at("10:30")) });
  await page.goto(`${alpha}/overview`);
  await expect(page.getByRole("heading", { name: "QA Live Alpha" })).toBeVisible();
  let release!: () => void;
  let held!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { held = resolve; });
  await page.route(`**/api/v1${alpha}/snapshot`, async route => {
    const actual = await route.fetch();
    held();
    await gate;
    await route.fulfill({ response: actual });
  }, { times: 1 });
  await page.clock.fastForward(30_000);
  await started;
  await page.getByRole("combobox", { name: "Switch event" }).selectOption(beta.split("/").at(-1)!);
  await expect(page.getByRole("heading", { name: "QA Draft Beta" })).toBeVisible();
  release();
  await expect(page.getByRole("region", { name: "Live schedule" })).toHaveCount(0);
  await expect(page.getByText("Alpha only", { exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "QA Live Alpha" })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "QA Draft Beta" })).toBeVisible();
});
