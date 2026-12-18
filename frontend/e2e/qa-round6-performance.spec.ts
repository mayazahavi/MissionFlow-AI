import { performance } from "node:perf_hooks";
import { expect, test, type Page } from "@playwright/test";

import { manager, seed } from "./qa-event-fixtures";

test.skip(process.env.MISSIONFLOW_E2E_ROUND6 !== "1"
  || process.env.MISSIONFLOW_E2E_BUILD !== "1"
  || process.env.MISSIONFLOW_E2E_PROVIDER_MODE !== "controlled", "Requires the isolated production bundle.");

function percentiles(values: number[]) {
  const sorted = [...values].sort((left, right) => left - right);
  const at = (point: number) => sorted[Math.ceil(point * sorted.length) - 1];
  return { count: values.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted.at(-1) };
}

test("R6-014D production bundle reaches an owned usable workspace", async ({ page, browser, request, baseURL }, info) => {
  test.setTimeout(180_000);
  const headers = await manager(page, request, "qa6-production-performance");
  const { root } = await seed(request, headers, "F2");
  const cold: Awaited<ReturnType<typeof journey>>[] = [];
  const warm: Awaited<ReturnType<typeof journey>>[] = [];
  const errors: { route: string; status: number }[] = [];
  let unhandled = 0;

  async function configure(target: Page) {
    await target.addInitScript(({ token }) => {
      if (window.location.protocol.startsWith("http")) sessionStorage.setItem("missionflow_token", token);
      if (PerformanceObserver.supportedEntryTypes.includes("largest-contentful-paint")) {
        new PerformanceObserver(list => {
          const last = list.getEntries().at(-1);
          if (last) document.documentElement?.setAttribute("data-qa6-lcp", String(last.startTime));
        }).observe({ type: "largest-contentful-paint", buffered: true });
      }
    }, { token: headers.Authorization.slice("Bearer ".length) });
    target.on("pageerror", () => { unhandled += 1; });
    target.on("response", response => {
      const url = new URL(response.url());
      if (url.origin === baseURL && response.status() >= 400) errors.push({ route: url.pathname, status: response.status() });
    });
  }

  async function journey(target: Page) {
    const start = performance.now();
    await target.goto("/", { waitUntil: "domcontentloaded" });
    await expect(target.getByRole("heading", { name: "Plan the event. Run the show." })).toBeVisible();
    const workspaceStart = performance.now();
    await target.goto("/events", { waitUntil: "domcontentloaded" });
    await expect(target.getByRole("article", { name: "Equipment Quantity Test" })).toBeVisible();
    await target.getByRole("link", { name: /Open event/ }).click();
    await expect(target.getByRole("heading", { name: "Equipment Quantity Test", exact: true })).toBeVisible();
    await target.getByRole("navigation", { name: "Event workspace" }).getByRole("link", { name: "Schedule", exact: true }).click();
    await expect(target).toHaveURL(new RegExp(`${root}/schedule$`));
    await expect(target.getByRole("heading", { name: "Room timeline", exact: true })).toBeVisible();
    await expect(target.getByRole("button", { name: "AI Planner", exact: true })).toBeVisible();
    const usableMs = performance.now() - workspaceStart;
    const navigation = await target.evaluate(() => {
      const entries = window.performance.getEntriesByType("resource") as PerformanceResourceTiming[];
      const scripts = entries.filter(item => new URL(item.name).pathname.endsWith(".js"));
      const lcp = document.documentElement.getAttribute("data-qa6-lcp");
      const load = window.performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      return { lcpMs: lcp === null ? null : Number(lcp), navMs: load?.duration ?? null,
        scriptCount: scripts.length, scriptBytes: scripts.reduce((total, item) => total + item.transferSize, 0),
        networkEntries: entries.length };
    });
    return { usableMs, publicAndWorkspaceMs: performance.now() - start, ...navigation };
  }

  for (let index = 0; index < 5; index++) {
    const context = await browser.newContext({ baseURL });
    try {
      const samplePage = await context.newPage();
      await configure(samplePage);
      cold.push(await journey(samplePage));
    } finally {
      await context.close();
    }
  }
  await configure(page);
  await journey(page);
  for (let index = 0; index < 10; index++) warm.push(await journey(page));

  const coldSummary = percentiles(cold.map(sample => sample.usableMs));
  const warmSummary = percentiles(warm.map(sample => sample.usableMs));
  await info.attach("production-workspace-performance.json", {
    contentType: "application/json",
    body: JSON.stringify({ cold, warm, coldSummary, warmSummary, errors, unhandled }),
  });
  expect(errors).toEqual([]);
  expect(unhandled).toBe(0);
  expect(coldSummary.p95).toBeLessThanOrEqual(3000);
  expect(warmSummary.p95).toBeLessThanOrEqual(2000);
});
