import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { EventSnapshot } from "../src/lib/types";
import { seed } from "./qa-event-fixtures";

const stage = process.env.MISSIONFLOW_E2E_RESTART_STAGE;
const run = process.env.MISSIONFLOW_E2E_RESTART_RUN ?? "";
const enabled = process.env.MISSIONFLOW_E2E_ROUND6 === "1"
  && process.env.MISSIONFLOW_E2E_PROVIDER_MODE === "controlled" && /^[a-f0-9]{12}$/.test(run);
const checkpoint = path.resolve("../backend/data", `round6-restart-${run}.json`);
const email = `qa6-restart-${run}@example.com`;
const password = "Round6PersistenceFixture!";

async function signIn(page: Page): Promise<Record<string, string>> {
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Email address", exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  const signedIn = page.waitForResponse(response => response.url().endsWith("/auth/login") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const logged = await signedIn;
  expect(logged.status()).toBe(200);
  await expect(page).toHaveURL(/\/events$/);
  return { Authorization: `Bearer ${(await logged.json()).access_token}` };
}

async function readState(request: APIRequestContext, root: string, headers: Record<string, string>) {
  const row = await request.get(`/api/v1${root}/snapshot`, { headers });
  expect(row.status()).toBe(200);
  const events = await request.get(`/api/v1${root}/history`, { headers });
  expect(events.status()).toBe(200);
  return { snapshot: await row.json() as EventSnapshot, history: await events.json() };
}

test("R6-020A prepares a persisted approved recovery and an isolated simulation", async ({ page, request }, info) => {
  test.skip(!enabled || stage !== "prepare", "Requires the first stage of the isolated restart runner.");
  test.setTimeout(120_000);
  const account = await request.post("/api/v1/auth/register", { data: {
    email, password, password_confirmation: password, full_name: "QA Persistence Owner",
  } });
  expect(account.status()).toBe(201);
  const headers = await signIn(page);
  const { root, baseline, snapshot } = await seed(request, headers, "F1-C");
  const workshop = baseline.resources.find(row => row.name === "Workshop Room")!;
  const innovation = baseline.resources.find(row => row.name === "Innovation Room")!;
  const session = baseline.activities.find(row => row.title === "Cybersecurity Workshop")!;
  const moved = await request.patch(`/api/v1${root}/activities/${session.id}`, {
    headers: { ...headers, "If-Match": String(baseline.event.version) }, data: { room_id: workshop.id },
  });
  expect(moved.status()).toBe(200);
  const validated = await request.post(`/api/v1${root}/activities/validate`, { headers });
  expect(validated.status()).toBe(200);
  expect((await validated.json()).feasible).toBe(true);
  const ready = await snapshot();
  const activated = await request.post(`/api/v1${root}/activate`, {
    headers: { ...headers, "If-Match": String(ready.event.version) },
  });
  expect(activated.status()).toBe(200);
  const live = await readState(request, root, headers);
  expect(live.snapshot.event.status).toBe("LIVE");
  expect(live.snapshot.planning_rules?.dependencies).toEqual(baseline.planning_rules?.dependencies);
  expect(live.snapshot.planning_rules?.dependencies).toHaveLength(10);

  await page.goto(`${root}/incidents/report`);
  await page.getByLabel("What happened?").fill("Innovation Room will be unavailable on March 15, 2027, from 10:00 to 12:30. Both times and rooms of activities are flexible.");
  await page.getByRole("button", { name: "Save and review" }).click();
  await page.getByRole("button", { name: "Analyze report" }).click();
  await expect(page.getByLabel("Incident type")).toBeVisible();
  const incident = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Confirm facts", exact: true }).click();
  await page.getByRole("button", { name: "Find recovery plans" }).click();
  await page.getByRole("button", { name: "Review and approve" }).click();
  const approval = page.waitForResponse(response => response.url().endsWith("/approve") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Approve changes" }).click();
  expect((await approval).ok()).toBe(true);
  const committed = await readState(request, root, headers);
  expect(committed.snapshot.event.version).toBe(live.snapshot.event.version + 1);
  expect(committed.snapshot.validation.feasible).toBe(true);
  const outage = committed.snapshot.resources.find(row => row.id === innovation.id)?.outages[0];
  expect(outage?.incident_id).toBe(incident.split("/").at(-1));
  expect(committed.history).toHaveLength(live.history.length + 1);

  await page.goto(`${root}/simulations`);
  await page.getByLabel("What would you like to simulate?").fill("What if Workshop Room is unavailable on March 15, 2027, from 11:30 to 12:30 and Sarah Levi is unavailable from 09:00 to 14:00 on the same day? Keep all original activity durations, requirements and dependencies.");
  await page.getByRole("button", { name: "Review AI hypothesis" }).click();
  const simulation = page.waitForResponse(response => response.url().endsWith("/simulate") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Run simulation" }).click();
  const simulated = await simulation;
  expect(simulated.ok()).toBe(true);
  expect((await simulated.json()).search_status).toBe("FEASIBLE");
  expect(await readState(request, root, headers)).toEqual(committed);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("banner").getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("missionflow_token"))).toBeNull();
  await writeFile(checkpoint, JSON.stringify({ root, incident, committed }), { encoding: "utf8", flag: "wx" });
  await info.attach("restart-baseline", { body: JSON.stringify({ version: committed.snapshot.event.version, auditCount: committed.history.length, outageCount: 1 }), contentType: "application/json" });
});

test("R6-020A signs in after restart and verifies the exact persisted plan", async ({ page, request }) => {
  test.skip(!enabled || stage !== "verify", "Requires the second stage of the isolated restart runner.");
  const { root, incident, committed } = JSON.parse(await readFile(checkpoint, "utf8"));
  const headers = await signIn(page);
  await page.goto(`${root}/schedule`);
  await expect(page.getByRole("heading", { name: "Room timeline", exact: true })).toBeVisible();
  await page.reload();
  expect(await readState(request, root, headers)).toEqual(committed);
  await page.goto(incident);
  await expect(page.getByText(/^resolved$/i).first()).toBeVisible();
  await page.goto(`${root}/history`);
  await expect(page.getByRole("heading", { name: "History", exact: true })).toBeVisible();
  expect(await readState(request, root, headers)).toEqual(committed);
});
