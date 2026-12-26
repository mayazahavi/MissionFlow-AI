import { expect, test, type Page } from "@playwright/test";
import axeCore from "axe-core";
import { manager, seed } from "./qa-event-fixtures";

async function checkGuide(page: Page, title: string) {
  const help = page.getByRole("button", { name: "Help", exact: true });
  await help.click();
  const guide = page.getByRole("dialog", { name: title, exact: true });
  await expect(guide).toBeVisible();
  await expect(guide.getByRole("listitem").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(help).toBeFocused();
}

test("page help follows the creation step and preserves the form", async ({ page }, info) => {
  await page.goto("/");
  await checkGuide(page, "Getting started");
  await page.goto("/register");
  await checkGuide(page, "Create an account");
  const password = "GuideReview2027!";
  await page.getByLabel("Full name").fill("Event Manager");
  await page.getByLabel("Email address").fill(`guide-${Date.now()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "My Events" })).toBeVisible();
  await checkGuide(page, "My Events");
  await page.getByRole("link", { name: "New event" }).click();
  await page.getByRole("button", { name: /Create with AI/ }).click();
  const brief = page.getByLabel("Event brief");
  await brief.fill("A conference in Tel Aviv");
  await page.getByRole("button", { name: "Help" }).click();
  const guide = page.getByRole("dialog", { name: "Create with AI · Event brief" });
  await expect(guide.getByText("Example")).toBeVisible();
  await page.addScriptTag({ content: axeCore.source });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: typeof axeCore }).axe;
    const result = await axe.run(".page-guide", {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return result.violations.map(row => row.id);
  });
  expect(violations).toEqual([]);
  await page.screenshot({ path: info.outputPath("event-brief-help.png") });
  await guide.getByRole("button", { name: "Got it" }).click();
  await expect(brief).toHaveValue("A conference in Tel Aviv");
  await page.getByRole("button", { name: /Create manually/ }).click();
  await page.getByLabel("Event name", { exact: true }).fill("Guide review");
  await page.getByLabel("Start in event time zone", { exact: true }).fill("2027-05-20 09:00");
  await page.getByLabel("End in event time zone", { exact: true }).fill("2027-05-20 17:00");
  const next = page.getByRole("button", { name: "Continue", exact: true });
  for (const step of ["Rooms", "Staff & equipment", "Activities", "Review"]) {
    await next.click();
    await checkGuide(page, `Create Event · ${step}`);
  }
  await expect(page.getByRole("heading", { name: "Guide review" }).first()).toBeVisible();
});

test("navigation explains each destination and help works inside the planner", async ({ page, request, hasTouch }, info) => {
  const headers = await manager(page, request, "nav-guide");
  const { root } = await seed(request, headers, "F2");
  await page.goto(`${root}/schedule`);
  const planner = page.getByRole("button", { name: "AI Planner", exact: true });
  if (!hasTouch) {
    const rail = page.locator("#workspace-navigation");
    const simulations = rail.getByRole("link", { name: "Simulations", exact: true });
    await simulations.hover();
    await expect(page.getByRole("tooltip")).toContainText("without changing the event schedule");
    await page.screenshot({ path: info.outputPath("navigation-hint.png"), animations: "disabled" });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toBeHidden();
    await page.getByRole("button", { name: "Collapse navigation" }).click();
    await simulations.focus();
    await expect(page.getByRole("tooltip")).toContainText("Test a possible disruption");
    await page.keyboard.press("Escape");
    await expect(simulations).toBeFocused();
    await expect(page.getByRole("tooltip")).toBeHidden();
    await planner.hover();
    await expect(page.getByRole("tooltip")).toContainText("choose times and rooms");
  }
  await planner.click();
  const drawer = page.getByRole("dialog", { name: "AI Schedule Planner" });
  const preferences = drawer.getByLabel("Scheduling preferences");
  await preferences.fill("Keep the keynote first.");
  await drawer.getByRole("button", { name: "Help" }).click();
  const guide = page.locator(".page-guide");
  await expect(guide.getByText("Example")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(preferences).toHaveValue("Keep the keynote first.");
  await drawer.getByRole("button", { name: "Close", exact: true }).click();

  await page.setViewportSize({ width: 360, height: 640 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  const menu = page.getByRole("dialog", { name: "Workspace navigation" });
  const destination = menu.getByRole("link", { name: "Simulations", exact: true });
  await expect(destination).toContainText("Test a possible disruption");
  await page.screenshot({ path: info.outputPath("mobile-menu.png") });
  if (hasTouch) await destination.tap();
  else await destination.click();
  await expect(page.getByRole("heading", { name: "Simulations", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Help" }).click();
  const mobileGuide = page.getByRole("dialog", { name: "Simulations · Describe" });
  await expect(mobileGuide).toBeVisible();
  await page.screenshot({ path: info.outputPath("mobile-guide.png") });
  await mobileGuide.getByRole("button", { name: "Got it" }).click();
  await page.getByRole("button", { name: "Manual room closure" }).click();
  await checkGuide(page, "Simulations · Review hypothesis");
  await expect(page.getByRole("heading", { name: "Review hypothetical changes" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("incident guidance follows the report, facts and recovery decision", async ({ page, request }) => {
  const headers = await manager(page, request, "incident-guide");
  const { root } = await seed(request, headers, "F1");
  await page.goto(`${root}/incidents`);
  await expect(page.getByRole("link", { name: "Report incident" })).toBeVisible();
  await checkGuide(page, "Incidents");
  await page.getByRole("link", { name: "Report incident" }).click();
  await page.getByLabel("What happened?").fill("The Opening Keynote speaker will arrive 30 minutes late.");
  await checkGuide(page, "Report incident");
  await page.getByRole("button", { name: "Save and review" }).click();
  const analyze = page.getByRole("button", { name: "Analyze report" });
  await expect(analyze).toBeVisible();
  await checkGuide(page, "Review incident · Analysis");
  await analyze.click();
  const confirm = page.getByRole("button", { name: "Confirm facts" });
  await expect(confirm).toBeEnabled();
  await checkGuide(page, "Review incident · Facts");
  await confirm.click();
  const find = page.getByRole("button", { name: "Find recovery plans" });
  await expect(find).toBeVisible();
  await checkGuide(page, "Review incident · Confirmed facts");
  await find.click();
  await expect(page.getByRole("button", { name: "Review and approve" })).toBeVisible();
  await checkGuide(page, "Compare recovery plans");
  await page.locator(".review-metrics").getByText("Disruption score", { exact: true }).hover();
  await expect(page.getByRole("tooltip")).toContainText("A lower score means less disruption");
});
