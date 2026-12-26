import { performance } from "node:perf_hooks";
import { expect, test } from "@playwright/test";

test("Measure login and navigation in a disposable workspace", async ({ browser, request, baseURL }) => {
  test.setTimeout(150_000);
  const email = `performance-${crypto.randomUUID()}@example.com`;
  const password = "BrowserPerformanceTest123!";
  const registration = await request.post("/api/v1/auth/register", { data: {
    full_name: "Performance Manager", email, password, password_confirmation: password,
  } });
  expect(registration.ok()).toBeTruthy();
  const { access_token } = await registration.json();
  const event = await request.post("/api/v1/events", {
    headers: { Authorization: `Bearer ${access_token}` },
    data: {
      name: "Event for timing", timezone: "Asia/Jerusalem", venue: { name: "Tel Aviv" },
      starts_at: "2027-05-01T06:00:00Z", ends_at: "2027-05-01T14:00:00Z",
    },
  });
  expect(event.ok()).toBeTruthy();
  const results: Record<string, number[]> = {};
  const record = (label: string, start: number) => (results[label] ??= []).push(performance.now() - start);
  for (let i = 0; i < 5; i++) {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => {
      if (response.url().includes("/api/v1/") && response.status() >= 400) errors.push(`Error ${response.status()}`);
    });
    let start = performance.now();
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Plan the event. Run the show." })).toBeVisible();
    record("Landing", start);
    start = performance.now();
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#email")).toBeVisible();
    record("Login form", start);
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    start = performance.now();
    const response = page.waitForResponse(r => r.url().endsWith("/auth/login") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    expect((await response).status()).toBe(200);
    record("Sign in API", start);
    await expect(page.getByRole("article", { name: "Event for timing" })).toBeVisible();
    record("Sign in to portfolio", start);
    start = performance.now();
    await page.getByRole("link", { name: /Open event/ }).click();
    await expect(page.getByRole("heading", { name: "Event for timing", exact: true })).toBeVisible();
    record("Overview", start);
    for (const label of ["Schedule", "Resources", "Incidents", "Simulations", "History", "Settings"]) {
      start = performance.now();
      await page.getByRole("navigation", { name: "Event workspace" }).getByRole("link", { name: label, exact: true }).click();
      const heading = label === "Settings" ? "Event settings" : label;
      await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible();
      record(label, start);
    }
    start = performance.now();
    await page.getByRole("link", { name: "Create Event", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Create Event", exact: true })).toBeVisible();
    record("Create Event", start);
    expect(errors).toEqual([]);
    await context.close();
  }
  const medians = Object.fromEntries(Object.entries(results).map(([label, times]) => {
    const sorted = [...times].sort((a, b) => a - b);
    return [label, Math.round(sorted[Math.floor(sorted.length / 2)])];
  }));
  console.log("Browser medians in ms", medians);
});
