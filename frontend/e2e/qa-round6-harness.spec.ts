import { expect, test } from "@playwright/test";

test.skip(process.env.MISSIONFLOW_E2E_ROUND6 !== "1", "Uses the isolated Round 6 harness.");

test("R6-001A/C migrated test service and empty owned workspace", async ({ page, request, browser }, info) => {
  const mode = process.env.MISSIONFLOW_E2E_PROVIDER_MODE ?? "controlled";
  const backend = `http://127.0.0.1:${process.env.MISSIONFLOW_E2E_BACKEND_PORT}`;
  const health = await request.get(`${backend}/health`);
  expect(health.status()).toBe(200);
  expect((await health.json()).status).toBe("ok");
  const ready = await request.get(`${backend}/ready`);
  expect(ready.status()).toBe(200);
  expect(await ready.json()).toEqual({ status: "ready" });
  const response = await request.get("/api/v1/system/capabilities");
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    ai_provider: mode === "controlled" ? "mock" : "gemini",
    simulated: mode === "controlled",
    ai_configured: mode !== "gemini-missing-key",
  });
  await page.goto("/register");
  const password = "Round6BrowserTestOnly!";
  await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Round 6 Harness");
  await page.getByRole("textbox", { name: "Email address", exact: true }).fill(`qa6-harness-${crypto.randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  const registration = page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/v1/auth/register" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  expect((await registration).status()).toBe(201);
  await expect(page).toHaveURL(/\/events$/);
  await expect(page.getByRole("heading", { name: "Your first event starts here" })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
  await info.attach("round6-browser", {
    body: JSON.stringify({ engine: browser.browserType().name(), version: browser.version(), project: info.project.name, mode }),
    contentType: "application/json",
  });
});
