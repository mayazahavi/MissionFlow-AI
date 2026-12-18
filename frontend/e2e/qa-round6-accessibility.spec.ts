import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { chromium, expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import axeCore from "axe-core";

import { manager, seed } from "./qa-event-fixtures";

test.skip(process.env.MISSIONFLOW_E2E_ROUND6 !== "1"
  || (process.env.MISSIONFLOW_E2E_PROVIDER_MODE ?? "controlled") !== "controlled",
"Uses the isolated Round 6 controlled workspace.");
test.describe.configure({ timeout: 180_000 });

const workspaceSections = [
  ["overview", "Equipment Quantity Test"], ["schedule", "Schedule"], ["resources", "Resources"],
  ["incidents", "Incidents"], ["simulations", "Simulations"], ["history", "History"], ["settings", "Event settings"],
] as const;

async function visit(page: Page, path: string, heading: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: heading, exact: true }).first())
    .toBeVisible({ timeout: 20_000 });
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
}

async function audit(page: Page, info: TestInfo, state: string) {
  await page.addScriptTag({ content: axeCore.source });
  const result = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: typeof axeCore }).axe;
    return axe.run({
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
  });
  const findings = result.violations.map(row => ({
    id: row.id, impact: row.impact, tags: row.tags, rule: row.helpUrl,
    targets: row.nodes.map(node => ({ selector: node.target, details: node.any.map(check => check.data) })),
  }));
  await info.attach(`axe-${state}.json`, {
    contentType: "application/json",
    body: JSON.stringify({ state, passes: result.passes.length, incomplete: result.incomplete.map(row => row.id), findings }),
  });
  if (findings.length) await page.screenshot({ path: info.outputPath(`axe-${state}.png`), fullPage: true });
  expect.soft(findings, state).toEqual([]);
}

test("R6-017A axe audit of the public and signed-in screens", async ({ page, request }, info) => {
  await visit(page, "/", "Plan the event. Run the show.");
  await audit(page, info, "landing");
  await visit(page, "/login", "Sign in");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await audit(page, info, "login-required-fields");
  await visit(page, "/register", "Create your account");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await audit(page, info, "register-required-fields");
  const headers = await manager(page, request, "qa6-axe");
  await visit(page, "/events", "My Events");
  await expect(page.getByRole("heading", { name: "Your first event starts here" })).toBeVisible();
  await audit(page, info, "portfolio-empty");
  const { root } = await seed(request, headers, "F2");
  await visit(page, "/events", "My Events");
  await expect(page.getByRole("article", { name: "Equipment Quantity Test" })).toBeVisible();
  await audit(page, info, "portfolio-populated");
  await visit(page, "/events/new", "Create Event");
  await page.getByRole("button", { name: /Create manually/ }).click();
  await audit(page, info, "create-manual");
  await page.getByRole("button", { name: /Create with AI/ }).click();
  await audit(page, info, "create-ai");
  for (const [section, heading] of workspaceSections) {
    await visit(page, `${root}/${section}`, heading);
    await audit(page, info, section);
  }
  await visit(page, `${root}/history`, "History");
  await page.getByRole("list", { name: "Audit history" }).getByRole("button").first().click();
  await expect(page.getByRole("dialog", { name: "Audit details" })).toBeVisible();
  await audit(page, info, "history-dialog");
  await page.keyboard.press("Escape");
  await visit(page, `${root}/settings`, "Event settings");
  await page.getByRole("button", { name: "Archive event", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Archive event?" })).toBeVisible();
  await audit(page, info, "settings-lifecycle-dialog");
});

test("R6-017A axe audit of loaded workspace controls and AI results", async ({ page, request }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const headers = await manager(page, request, "qa6-axe-workflows");
  const { root, snapshot, at } = await seed(request, headers, "F2");
  await visit(page, `${root}/resources`, "Resources");
  await page.getByRole("button", { name: /Room A/ }).first().click();
  await expect(page.getByRole("dialog", { name: "Room A" })).toBeVisible();
  await audit(page, info, "resource-details");
  await page.keyboard.press("Escape");

  await visit(page, `${root}/schedule`, "Schedule");
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Scheduled activities" })).toBeVisible();
  await audit(page, info, "schedule-list");
  await page.getByRole("button", { name: "Validate schedule", exact: true }).click();
  await expect(page.getByText("Schedule validated", { exact: true })).toBeVisible();
  await audit(page, info, "schedule-validation");
  await page.getByRole("button", { name: "AI Planner", exact: true }).click();
  await page.getByLabel("Scheduling preferences").fill("Keep Product Demonstration A in Room A and Product Demonstration B in Room B from 11:00 to 12:00 on April 15, 2027. Both need one projector.");
  await page.getByRole("button", { name: "Generate preview" }).click();
  await expect(page.getByRole("button", { name: "Apply schedule" })).toBeEnabled({ timeout: 40_000 });
  await audit(page, info, "schedule-preview");
  await page.keyboard.press("Escape");

  await page.goto(`${root}/incidents/report`);
  await page.getByLabel("What happened?").fill("Portable Projector #1 is unavailable on April 15, 2027, from 10:30 to 13:00. One unit remains available. Times and rooms are flexible.");
  await audit(page, info, "incident-report");
  await page.getByRole("button", { name: "Save and review" }).click();
  await page.getByRole("button", { name: "Analyze report" }).click();
  await expect(page.getByLabel("Incident type")).toBeVisible();
  await audit(page, info, "incident-review");
  await page.getByRole("button", { name: "Confirm facts", exact: true }).click();
  await page.getByRole("button", { name: "Find recovery plans" }).click();
  await expect(page.getByRole("button", { name: "Review and approve" })).toBeVisible();
  await audit(page, info, "incident-plans");
  await page.getByRole("button", { name: "Review and approve" }).click();
  await expect(page.getByRole("button", { name: "Approve changes" })).toBeVisible();
  await audit(page, info, "incident-approval");

  const beforeSimulation = await snapshot();
  await page.goto(`${root}/simulations`);
  await page.getByLabel("What would you like to simulate?").fill("What if one of the two Portable Projector units is unavailable on April 15, 2027, from 10:30 to 13:00? Preserve both activities and durations; timing and room selection are flexible.");
  await page.getByRole("button", { name: "Review AI hypothesis" }).click();
  await expect(page.getByRole("button", { name: "Run simulation" })).toBeEnabled();
  await audit(page, info, "simulation-review");
  const simulation = page.waitForResponse(response => response.url().endsWith("/simulate") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Run simulation" }).click();
  expect((await simulation).ok()).toBe(true);
  await expect(page.getByRole("heading", { name: "Recovery alternatives" })).toBeVisible();
  await audit(page, info, "simulation-results");
  expect(await snapshot()).toEqual(beforeSimulation);

  const [demo] = beforeSimulation.activities;
  const locked = await request.patch(`/api/v1${root}/activities/${demo.id}`, {
    headers: { ...headers, "If-Match": String(beforeSimulation.event.version) }, data: { locked: true },
  });
  expect(locked.status()).toBe(200);
  const beforeBlocked = await snapshot();
  const lockedRoom = beforeBlocked.resources.find(resource => resource.id === demo.room_id);
  expect(lockedRoom).toBeDefined();
  await page.reload();
  await page.getByRole("button", { name: "Manual room closure" }).click();
  await page.getByRole("combobox", { name: "Resource", exact: true }).selectOption({ label: lockedRoom!.name });
  await page.getByLabel("From", { exact: true }).fill(at("10:30").slice(0, 16));
  await page.getByLabel("Until", { exact: true }).fill(at("13:00").slice(0, 16));
  const impossible = page.waitForResponse(response => response.url().endsWith("/simulate") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Run simulation" }).click();
  expect((await (await impossible).json()).search_status).toBe("INFEASIBLE");
  await expect(page.getByText("No feasible plan.", { exact: true })).toBeVisible();
  await audit(page, info, "simulation-infeasible");
  expect(await snapshot()).toEqual(beforeBlocked);
});

test("R6-017A/018B/018D a locked recovery and empty History remain usable on a phone", async ({ page, request, browserName }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  const headers = await manager(page, request, "qa6-mobile-negative");
  const { root, at, snapshot, baseline } = await seed(request, headers, "F2");
  const activity = baseline.activities[0];
  const longName = "International Operations Summit — סדנת תכנון בינלאומית לאירועים ולניהול משאבים";
  const renamed = await request.patch(`/api/v1${root}`, {
    headers: { ...headers, "If-Match": String(baseline.event.version) },
    data: { name: longName },
  });
  expect(renamed.status()).toBe(200);
  const locked = await request.patch(`/api/v1${root}/activities/${activity.id}`, {
    headers: { ...headers, "If-Match": String(baseline.event.version + 1) },
    data: { locked: true },
  });
  expect(locked.status()).toBe(200);
  const slot = await snapshot();
  const reported = await request.post(`/api/v1${root}/incidents`, {
    headers, data: { raw_text: "Room A is closed from 10:30 to 13:00 on April 15, 2027." },
  });
  expect(reported.status()).toBe(201);
  const incident = (await reported.json()).id;
  const incidentApi = `/api/v1/incidents/${incident}`;
  expect((await request.post(`${incidentApi}/interpret`, { headers })).status()).toBe(200);
  const confirmed = await request.post(`${incidentApi}/confirm`, {
    headers, data: { base_version: slot.event.version, facts: {
      type: "ROOM_UNAVAILABLE",
      unavailability: { resource_id: activity.room_id, starts_at: at("10:30"), ends_at: at("13:00") },
    } },
  });
  expect(confirmed.status(), await confirmed.text()).toBe(200);

  await visit(page, `${root}/overview`, longName);
  await audit(page, info, "mobile-bilingual-overview");
  if (browserName === "chromium") {
    await page.coverage.startJSCoverage();
  }
  await visit(page, `${root}/incidents/${incident}`, "Review incident");
  const generate = page.waitForResponse(response => response.url().endsWith(`${incidentApi}/generate`));
  await page.getByRole("button", { name: "Find recovery plans" }).click();
  const outcome = await (await generate).json();
  expect(outcome.incident.status).toBe("NO_FEASIBLE_SOLUTION");
  expect(outcome.proposals).toEqual([]);
  await expect(page.getByText(outcome.incident.error_message, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve changes" })).toHaveCount(0);
  await audit(page, info, "mobile-incident-infeasible");
  expect(await snapshot()).toEqual(slot);

  if (browserName === "chromium") {
    const coverage = (await page.coverage.stopJSCoverage()).flatMap(entry => {
      if (!entry.url.startsWith("http")) return [];
      const pathname = new URL(entry.url).pathname;
      if (!pathname.startsWith("/src/")) return [];
      return [{
        module: pathname,
        sourceCodeUnits: entry.source?.length ?? 0,
        observedFunctions: entry.functions.length,
        executedFunctions: entry.functions.filter(fn => (fn.ranges[0]?.count ?? 0) > 0).length,
      }];
    });
    await info.attach("chromium-mobile-first-party-coverage.json", {
      contentType: "application/json",
      body: JSON.stringify(coverage),
    });
    expect(coverage.some(entry => entry.module.endsWith("/IncidentsPage.tsx")
      && entry.executedFunctions > 0)).toBe(true);
  }

  await visit(page, `${root}/history`, "History");
  await page.getByLabel("Origin").selectOption("manager_approval");
  await expect(page.getByRole("heading", { name: "No matching changes" })).toBeVisible();
  await audit(page, info, "mobile-history-filter-empty");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
  expect(pageErrors).toEqual([]);
  await page.screenshot({ path: info.outputPath("mobile-history-filter-empty.png"), fullPage: true });
});

test("R6-017D mobile target size, usable focus and reduced motion on sign-in", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await visit(page, "/login", "Sign in");
  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
  const email = page.getByRole("textbox", { name: "Email address", exact: true });
  const password = page.getByLabel("Password", { exact: true });
  const submit = page.getByRole("button", { name: "Sign in", exact: true });
  for (const [control, name] of [[email, "email"], [password, "password"], [submit, "sign-in"]] as const) {
    const box = await control.boundingBox();
    expect(box, name).not.toBeNull();
    expect(box!.width, name).toBeGreaterThanOrEqual(24);
    expect(box!.height, name).toBeGreaterThanOrEqual(24);
  }
  await email.focus();
  await page.keyboard.press("Tab");
  await expect(password).toBeFocused();
  const indication = await password.evaluate(element => {
    const { outlineWidth, outlineStyle, outlineColor } = getComputedStyle(element);
    const { x, y, width, height } = element.getBoundingClientRect();
    const top = document.elementFromPoint(x + width / 2, y + height / 2);
    return { outlineWidth, outlineStyle, outlineColor, notObscured: top === element };
  });
  expect(indication.outlineStyle).not.toBe("none");
  expect(parseFloat(indication.outlineWidth)).toBeGreaterThanOrEqual(2);
  expect(indication.notObscured).toBe(true);
  await info.attach("mobile-sign-in-focus.json", { body: JSON.stringify(indication), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("mobile-sign-in-focus.png") });
});

test("R6-017D measured control boundary and text contrast", async ({ page, request }, info) => {
  await visit(page, "/login", "Sign in");
  const measurements = await page.evaluate(() => {
    const email = document.querySelector<HTMLInputElement>("#email")!;
    const submit = document.querySelector<HTMLButtonElement>(".auth-submit")!;
    const heading = document.querySelector<HTMLElement>("h1")!;
    const color = (value: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b];
    };
    const luminance = (value: string) => color(value).map(channel => {
      const s = channel / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const ratio = (foreground: string, background: string) => {
      const a = luminance(foreground), b = luminance(background);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    };
    const field = getComputedStyle(email), button = getComputedStyle(submit);
    const surface = field.backgroundColor;
    return {
      fieldBorder: ratio(field.borderTopColor, surface),
      fieldText: ratio(field.color, surface),
      buttonText: ratio(button.color, button.backgroundColor),
      headingText: ratio(getComputedStyle(heading).color, surface),
      borderColor: field.borderTopColor,
      fieldBackground: surface,
    };
  });
  await info.attach("computed-control-contrast.json", {
    body: JSON.stringify(measurements), contentType: "application/json",
  });
  expect.soft(measurements.fieldBorder).toBeGreaterThanOrEqual(3);
  expect.soft(measurements.fieldText).toBeGreaterThanOrEqual(4.5);
  expect.soft(measurements.buttonText).toBeGreaterThanOrEqual(4.5);
  expect.soft(measurements.headingText).toBeGreaterThanOrEqual(3);
  const headers = await manager(page, request, "qa6-control-contrast");
  const { root } = await seed(request, headers, "F2");
  await visit(page, "/events", "My Events");
  const search = page.locator(".search-input").filter({ has: page.getByRole("textbox", { name: "Search events" }) });
  await expect(search).toBeVisible();
  const colors = (control: Locator) => control.evaluate(element => {
    const style = getComputedStyle(element);
    return { borderColor: style.borderTopColor, background: style.backgroundColor };
  });
  expect(await colors(search)).toEqual({
    borderColor: measurements.borderColor, background: measurements.fieldBackground,
  });
  await visit(page, `${root}/schedule`, "Schedule");
  expect(await colors(page.getByRole("combobox", { name: "Room", exact: true }))).toEqual({
    borderColor: measurements.borderColor, background: measurements.fieldBackground,
  });
  await page.getByRole("button", { name: "AI Planner", exact: true }).click();
  const textarea = page.getByLabel("Scheduling preferences");
  await expect(textarea).toBeVisible();
  // The dialog may focus its first input automatically. Remove focus by moving
  // it to the other eligible control before measuring the resting boundary.
  await page.getByRole("button", { name: "Generate preview" }).focus();
  expect(await colors(textarea)).toEqual({
    borderColor: measurements.borderColor, background: measurements.fieldBackground,
  });
});

test("R6-017B/018C keyboard controls operate timeline and modal in the browser engine", async ({ page, request }, info) => {
  const headers = await manager(page, request, "qa6-keyboard-dialog");
  const { root, snapshot } = await seed(request, headers, "F2");
  const before = await snapshot();
  await visit(page, `${root}/schedule`, "Schedule");
  const activity = page.getByRole("button", { name: /^Product Demonstration A,/ });
  await activity.focus();
  await expect(activity).toBeFocused();
  await page.keyboard.press("Enter");
  const details = page.getByRole("dialog", { name: "Activity details" });
  await expect(details).toBeVisible();
  await page.keyboard.press("Tab");
  expect(await details.evaluate(node => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Shift+Tab");
  expect(await details.evaluate(node => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(activity).toBeFocused();
  const list = page.getByRole("button", { name: "List", exact: true });
  await list.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("heading", { name: "Scheduled activities" })).toBeVisible();
  const planner = page.getByRole("button", { name: "AI Planner", exact: true });
  await planner.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "AI Schedule Planner" });
  await expect(dialog).toBeVisible();
  const preferences = dialog.getByLabel("Scheduling preferences");
  await preferences.focus();
  await page.keyboard.insertText("Schedule the workshop.");
  await expect(preferences).toHaveValue("Schedule the workshop.");
  await page.keyboard.press("Tab");
  expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(planner).toBeFocused();
  expect(await snapshot()).toEqual(before);
  await page.screenshot({ path: info.outputPath("keyboard-focus-after-dialog.png") });
});

test("R6-017C a successful simulation exposes a completion announcement", async ({ page, request }) => {
  const headers = await manager(page, request, "qa6-simulation-announcement");
  const { root, baseline, snapshot } = await seed(request, headers, "F2");
  await page.goto(`${root}/simulations`);
  await page.getByLabel("What would you like to simulate?").fill("What if one of the two Portable Projector units is unavailable on April 15, 2027, from 10:30 to 13:00? Preserve both activities and durations; timing and room selection are flexible.");
  await page.getByRole("button", { name: "Review AI hypothesis" }).click();
  await page.getByRole("button", { name: "Run simulation" }).click();
  await expect(page.getByRole("heading", { name: "Simulation result", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Simulation result ready. Active schedule unchanged." })).toHaveCount(1);
  expect(await snapshot()).toEqual(baseline);
  if (process.env.MISSIONFLOW_E2E_SCREEN_READER === "1") {
    // Keep the focused result available for external Speech Viewer observation.
    await page.waitForTimeout(6_000);
  }
});

test("R6-006E/007B/017A/017B/017D/018D error recovery and mixed-language review keep controls usable", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  const apiHeaders: boolean[] = [];
  const credential = process.env.MISSIONFLOW_E2E_CREDENTIAL_CANARY;
  if (credential) {
    page.on("response", response => {
      if (new URL(response.url()).pathname.startsWith("/api/v1/")) {
        apiHeaders.push(![response.url(), JSON.stringify(response.request().headers()),
          JSON.stringify(response.headers())].some(value => value.includes(credential)));
      }
    });
  }
  const headers = await manager(page, request, "qa6-error-state");
  const { root, snapshot } = await seed(request, headers, "F2");
  const before = await snapshot();
  await page.route(`**/api/v1${root}/snapshot`, route => route.fulfill({
    status: 503, json: { detail: "The event snapshot is temporarily unavailable" },
  }), { times: 2 });
  await page.goto(`${root}/overview`);
  await expect(page.getByText("The event snapshot is temporarily unavailable")).toBeVisible();
  await audit(page, info, "overview-snapshot-unavailable");
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: before.event.name, exact: true })).toBeVisible();
  expect(await snapshot()).toEqual(before);

  const validated = await request.post(`/api/v1${root}/activities/validate`, { headers });
  expect(validated.status()).toBe(200);
  expect((await validated.json()).feasible).toBe(true);
  const activated = await request.post(`/api/v1${root}/activate`, {
    headers: { ...headers, "If-Match": String(before.event.version) },
  });
  expect(activated.status()).toBe(200);
  await visit(page, `${root}/overview`, before.event.name);
  expect((await snapshot()).event.status).toBe("LIVE");
  await audit(page, info, "overview-live");
  const baseline = await snapshot();

  await visit(page, `${root}/simulations`, "Simulations");
  const prompt = "מה אם אחת משתי יחידות Portable Projector לא זמינה ב-15 באפריל 2027 בין 10:30 ל-13:00? Please respond in English.";
  const input = page.getByLabel("What would you like to simulate?");
  await input.fill(prompt);
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/api/v1${root}/simulate/interpret`, async route => {
    await paused;
    await route.fulfill({ status: 504, json: {
      detail: { code: "AI_TIMEOUT", message: "The AI request timed out. Try again." },
    } });
  }, { times: 1 });
  const review = page.getByRole("button", { name: "Review AI hypothesis" });
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(review).toBeDisabled();
  await audit(page, info, "simulation-pending-disabled");
  release();
  await expect(page.getByText("The AI request timed out. Try again.", { exact: true })).toBeVisible();
  await expect(input).toHaveValue(prompt);
  await audit(page, info, "simulation-provider-error");
  await expect(review).toBeEnabled();
  const interpreted = page.waitForResponse(response => response.url().endsWith("/simulate/interpret")
    && response.request().method() === "POST");
  await review.focus();
  await page.keyboard.press("Enter");
  const confirmed = await (await interpreted).json();
  expect(confirmed.hypothesis.response_preference.language).toBe("en");
  const run = page.getByRole("button", { name: "Run simulation" });
  await expect(run).toBeEnabled();
  await run.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("heading", { name: "Simulation result", exact: true })).toBeVisible();
  await audit(page, info, "simulation-recovered");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(await snapshot()).toEqual(baseline);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  expect(pageErrors).toEqual([]);
  if (credential) {
    const results = await page.evaluate(async ({ eventRoot, marker }) => {
      const token = sessionStorage.getItem("missionflow_token");
      const paths = ["/api/v1/system/capabilities", "/api/v1/auth/me",
        `/api/v1${eventRoot}/snapshot`, `/api/v1${eventRoot}/history`, `/api/v1${eventRoot}/incidents`];
      return Promise.all(paths.map(async url => {
        const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        return { status: response.status, absent: !(await response.text()).includes(marker) };
      }));
    }, { eventRoot: root, marker: credential });
    expect(results.every(result => result.status === 200 && result.absent)).toBe(true);
    expect(apiHeaders.length).toBeGreaterThan(3);
    expect(apiHeaders.every(Boolean)).toBe(true);
    expect(await page.evaluate(marker => ![...Object.values(localStorage), ...Object.values(sessionStorage),
      document.documentElement.textContent].some(value => value?.includes(marker)), credential)).toBe(true);
  }
  await page.screenshot({ path: info.outputPath("simulation-recovered.png"), fullPage: true });
});

async function verifyReflow(page: Page, title: Locator, info: TestInfo, state: string) {
  await expect(title).toBeVisible();
  const overflow = await page.evaluate(() => Math.max(
    document.body.scrollWidth, document.documentElement.scrollWidth,
  ) - document.documentElement.clientWidth);
  if (overflow > 1) await page.screenshot({ path: info.outputPath(`reflow-${state}.png`), fullPage: true });
  expect.soft(overflow, state).toBeLessThanOrEqual(1);
}

test("R6-017D/018B browser zoom at 200 percent keeps primary controls operable", async ({ request, baseURL, browserName }, info) => {
  test.skip(browserName !== "chromium" || info.project.name !== "chromium", "Requires bundled Chromium extension support.");
  const extension = info.outputPath("zoom-extension");
  await mkdir(extension, { recursive: true });
  await writeFile(path.join(extension, "manifest.json"), JSON.stringify({
    manifest_version: 3, name: "MissionFlow disposable zoom fixture", version: "1.0",
    background: { service_worker: "worker.js" },
  }));
  await writeFile(path.join(extension, "worker.js"), "chrome.runtime.onInstalled.addListener(() => undefined);");
  const context = await chromium.launchPersistentContext(info.outputPath("zoom-profile"), {
    baseURL, channel: "chromium", viewport: null, deviceScaleFactor: undefined,
    ignoreDefaultArgs: ["--disable-extensions"], args: [
      "--window-size=1280,900", `--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
    ],
  });
  try {
    const page = context.pages()[0];
    await visit(page, "/login", "Sign in");
    const one = await page.evaluate(() => ({ width: document.documentElement.clientWidth, dpr: devicePixelRatio }));
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const browserZoom = await worker.evaluate(async () => {
      const { tabs } = (globalThis as unknown as { chrome: { tabs: {
        query: (query: { active: boolean }) => Promise<{ id: number }[]>;
        setZoom: (id: number, factor: number) => Promise<void>;
        getZoom: (id: number) => Promise<number>;
      } } }).chrome;
      const [tab] = await tabs.query({ active: true });
      await tabs.setZoom(tab.id, 2);
      return tabs.getZoom(tab.id);
    });
    expect(browserZoom).toBe(2);
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBeCloseTo(one.dpr * 2, 5);
    const two = await page.evaluate(() => ({ width: document.documentElement.clientWidth, dpr: devicePixelRatio }));
    expect(two.width).toBeLessThanOrEqual(Math.ceil(one.width / 2) + 1);
    await verifyReflow(page, page.getByRole("heading", { name: "Sign in", exact: true }), info, "zoom-login");
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();

    const headers = await manager(page, request, "qa6-real-browser-zoom");
    const { root } = await seed(request, headers, "F2");
    await visit(page, "/events", "My Events");
    await verifyReflow(page, page.getByRole("heading", { name: "My Events", exact: true }), info, "zoom-portfolio");
    await visit(page, `${root}/schedule`, "Schedule");
    await verifyReflow(page, page.getByRole("heading", { name: "Schedule", exact: true }), info, "zoom-schedule");
    const planner = page.getByRole("button", { name: "AI Planner", exact: true });
    await planner.click();
    const dialog = page.getByRole("dialog", { name: "AI Schedule Planner" });
    await expect(dialog.getByLabel("Scheduling preferences")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Generate preview" })).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(planner).toBeFocused();
    expect(await page.evaluate(() => devicePixelRatio)).toBeCloseTo(one.dpr * 2, 5);
    await page.screenshot({ path: info.outputPath("schedule-browser-zoom-200.png"), fullPage: true });
    await info.attach("browser-zoom.json", { body: JSON.stringify({ browserZoom, one, two }),
      contentType: "application/json" });
  } finally {
    await context.close();
  }
});

for (const [width, height] of [[1440, 900], [1280, 800], [768, 1024], [390, 844], [320, 568], [720, 450]]) {
  test(`R6-018B all primary routes reflow at ${width}×${height}`, async ({ page, request }, info) => {
    await page.setViewportSize({ width, height });
    const publicRoutes = [["/", "Plan the event. Run the show."], ["/login", "Sign in"], ["/register", "Create your account"]];
    for (const [path, name] of publicRoutes) {
      await visit(page, path, name);
      await verifyReflow(page, page.getByRole("heading", { name, exact: true }), info, name);
    }
    const headers = await manager(page, request, `qa6-reflow-${width}`);
    const { root } = await seed(request, headers, "F2");
    for (const [path, name] of [
      ["/events", "My Events"], ["/events/new", "Create Event"],
      ...workspaceSections.map(([path, title]) => [`${root}/${path}`, title]),
    ]) {
      await visit(page, path, name);
      await verifyReflow(page, page.getByRole("heading", { name, exact: true }).first(), info, name);
      if ((width === 1440 || width === 320) && path.endsWith("/schedule")) {
        await page.screenshot({ path: info.outputPath(`schedule-${width}x${height}.png`), fullPage: true });
      }
    }
  });
}
