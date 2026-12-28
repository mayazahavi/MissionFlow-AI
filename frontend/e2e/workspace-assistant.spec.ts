import { expect, test } from "@playwright/test";
import axeCore from "axe-core";

import type { AssistantQuestion } from "../src/lib/types";
import { manager, seed } from "./qa-event-fixtures";

test("questions use the current page and only the active event's conversation", async ({ page, request }, info) => {
  const calls: AssistantQuestion[] = [];
  await page.route("**/api/v1/assistant", async route => {
    calls.push(route.request().postDataJSON());
    await route.fulfill({ json: { answer: "בדקי את לוח הזמנים.", destination: "schedule" } });
  });
  await page.goto("/login");
  const trigger = page.getByRole("button", { name: "Ask AI", exact: true });
  await expect(trigger).toHaveCount(0);
  const headers = await manager(page, request, "assistant");
  const { root, snapshot, baseline } = await seed(request, headers, "F2");
  await page.goto(root + "/overview");
  await trigger.click();
  const panel = page.getByRole("dialog", { name: "MissionFlow Assistant" });
  const input = panel.getByRole("textbox");
  await expect(input).toBeFocused();
  await expect(panel).toContainText("Equipment Quantity Test");
  await page.screenshot({ path: info.outputPath("assistant-start.png"), animations: "disabled" });
  expect(calls).toHaveLength(0);
  await input.fill("מה מצב האירוע?");
  await input.press("Enter");
  const link = panel.getByRole("link", { name: "Open Schedule" });
  await expect(link).toBeVisible();
  expect(calls[0]).toMatchObject({ question: "מה מצב האירוע?", event_id: baseline.event.id, history: [] });
  await page.screenshot({ path: info.outputPath("assistant-answer.png"), animations: "disabled" });
  await link.click();
  await expect(page).toHaveURL(new RegExp("/schedule$"));
  await expect(panel).toBeHidden();
  await expect(page.getByRole("heading", { name: "Room timeline" })).toBeVisible();
  await trigger.click();
  await expect(panel).toContainText("בדקי את לוח הזמנים.");
  await expect(panel).toContainText("Schedule");
  await input.fill("What next?");
  await input.press("Enter");
  await expect.poll(() => calls.length).toBe(2);
  await expect(panel.locator(".assistant-answer")).toHaveCount(2);
  await expect(link).toHaveCount(0);
  expect(calls[1].page).toContain("Schedule");
  expect(calls[1].history).toEqual([{ question: "מה מצב האירוע?", answer: "בדקי את לוח הזמנים." }]);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.getByRole("button", { name: "Help", exact: true }).click();
  await expect(page.getByRole("listitem").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "My Events" }).first().click();
  await expect(page).toHaveURL(/\/events$/);
  await expect(page.getByRole("heading", { name: "My Events", exact: true })).toBeVisible();
  await trigger.click();
  await expect(panel).toContainText("Your workspace");
  await expect(panel).not.toContainText("מה מצב האירוע?");
  expect(calls).toHaveLength(2);
  expect(await snapshot()).toEqual(baseline);
});

test("a mobile user can retry a failed question and clear the conversation", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await manager(page, request, "mobile-assistant");
  let count = 0;
  await page.route("**/api/v1/assistant", async route => {
    count++;
    if (count === 1) {
      await route.fulfill({ status: 429, headers: { "Retry-After": "60" }, json: { detail: "Rate limit reached." } });
    } else {
      await route.fulfill({ json: { answer: "Use New event.", destination: "create" } });
    }
  });
  await page.goto("/events");
  await page.getByRole("button", { name: "Ask AI" }).click();
  const panel = page.getByRole("dialog", { name: "MissionFlow Assistant" });
  await page.screenshot({ path: info.outputPath("assistant-mobile.png"), animations: "disabled" });
  const violations = await page.evaluate(async source => {
    const axe = (new Function(source + "; return axe;"))();
    const result = await axe.run(".assistant-panel", { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] } });
    return result.violations.map((item: { id: string }) => item.id);
  }, axeCore.source);
  expect(violations).toEqual([]);
  await panel.getByRole("button", { name: "What should I do on this page?" }).click();
  await expect(panel.getByRole("alert")).toContainText("Suggested wait: 1 minute");
  expect(count).toBe(1);
  await panel.getByRole("button", { name: "Retry question" }).click();
  await expect(panel).toContainText("Use New event.");
  await panel.getByRole("button", { name: "Clear conversation" }).click();
  await expect(panel).not.toContainText("Use New event.");
  expect(count).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("live Gemini answers with current facts and a Hebrew follow-up", async ({ page, request }) => {
  test.skip(process.env.MISSIONFLOW_E2E_LIVE_AI !== "1" || process.env.MISSIONFLOW_ASSISTANT_LIVE !== "1",
    "Explicit opt-in for two Gemini requests on an isolated event.");
  test.setTimeout(120_000);
  const headers = await manager(page, request, "live-assistant");
  const { root, snapshot, baseline } = await seed(request, headers, "F2");
  await page.goto(root + "/schedule");
  await page.getByRole("button", { name: "Ask AI" }).click();
  const panel = page.getByRole("dialog", { name: "MissionFlow Assistant" });
  const input = panel.getByRole("textbox");
  const answers = panel.locator(".assistant-answer p");
  await input.fill("Which room and local start time are assigned to Product Demonstration A? Answer in English.");
  await input.press("Enter");
  await expect(answers.first().or(panel.getByRole("alert"))).toContainText("Room A", { timeout: 55_000 });
  await expect(answers.first()).toContainText("11:00");
  await input.fill("ובאיזה חדר מתקיימת ההדגמה השנייה? ענה בעברית.");
  await input.press("Enter");
  await expect(answers.nth(1).or(panel.getByRole("alert"))).toContainText("Room B", { timeout: 55_000 });
  await expect(answers.last()).toContainText(/[א-ת]/);
  expect(await snapshot()).toEqual(baseline);
});
