import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

async function signIn(page: Page, request: APIRequestContext, label: string) {
  const password = "RegressionReview2027!";
  const response = await request.post("/api/v1/auth/register", { data: {
    full_name: "Regression Reviewer", email: `${label}-${Date.now()}@example.com`, password, password_confirmation: password,
  } });
  expect(response.ok()).toBeTruthy();
  const { access_token: token } = await response.json();
  await page.addInitScript(value => sessionStorage.setItem("missionflow_token", value), token);
  return { Authorization: `Bearer ${token}` };
}

test("recovers event and incident saves after the server response is lost and the page reloads", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Run the save recovery journey once.");
  test.setTimeout(80_000);
  const headers = await signIn(page, request, "recover-save");
  const writes: Record<string, string[]> = {};
  const savedIds: Record<string, string> = {};

  await page.route(/\/api\/v1\/events(?:\/[^/]+\/incidents)?$/, async route => {
    const sent = route.request();
    if (sent.method() !== "POST") return route.continue();
    const path = new URL(sent.url()).pathname;
    (writes[path] ??= []).push(sent.headers()["idempotency-key"]);
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    if (savedIds[path]) {
      expect((await response.json()).id).toBe(savedIds[path]);
      await route.fulfill({ response });
      return;
    }
    savedIds[path] = (await response.json()).id;
    await route.abort("failed");
  });

  async function recover() {
    await expect(page.getByRole("heading", { name: "Previous save needs confirmation" })).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Retry previous save" }).click();
  }

  await page.goto("/events/new");
  await page.getByLabel("Event name", { exact: true }).fill("Conference whose response was lost");
  await page.getByLabel("Time zone", { exact: true }).fill("UTC");
  await page.getByRole("textbox", { name: "Start in event time zone", exact: true }).fill("2027-05-20 09:00");
  await page.getByRole("textbox", { name: "End in event time zone", exact: true }).fill("2027-05-20 17:00");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await recover();
  const eventId = savedIds["/api/v1/events"];
  await expect(page).toHaveURL(new RegExp(`/events/${eventId}/schedule$`));
  expect(await (await request.get("/api/v1/events", { headers })).json()).toHaveLength(1);

  await page.goto(`/events/${eventId}/incidents/report`);
  await page.getByLabel("What happened?").fill("The presentation microphone is unavailable.");
  await page.getByRole("button", { name: "Save and review" }).click();
  await recover();
  const incidentsPath = `/api/v1/events/${eventId}/incidents`;
  await expect(page).toHaveURL(new RegExp(`/incidents/${savedIds[incidentsPath]}$`));
  expect(await (await request.get(incidentsPath, { headers })).json()).toHaveLength(1);
  for (const keys of Object.values(writes)) {
    expect(keys[0]).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0]]);
  }
});

test("keeps edited draft time zones and local hours through save, clarification and reload", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Run the draft editing journey once.");
  test.setTimeout(70_000);
  const headers = await signIn(page, request, "draft-timezone");
  const created = await request.post("/api/v1/event-drafts/interpret", { headers, data: { text: "Plan a conference" } });
  expect(created.ok()).toBeTruthy();
  const { id, version, draft } = await created.json();
  const path = `/api/v1/event-drafts/${id}`;
  const prepared = await request.patch(path, { headers, data: { base_version: version, draft: {
    ...draft, name: "Time zone workshop", timezone: "Asia/Jerusalem", starts_at: "2027-05-20T06:00:00Z", ends_at: "2027-05-20T14:00:00Z",
  } } });
  expect(prepared.ok()).toBeTruthy();

  await page.goto(`/events/new?draft=${id}`);
  const zone = page.getByLabel("Time zone", { exact: true });
  const start = page.getByRole("textbox", { name: "Start in event time zone", exact: true });
  const end = page.getByRole("textbox", { name: "End in event time zone", exact: true });
  await expect(zone).toHaveValue("Asia/Jerusalem");
  await zone.fill("Europe/London");
  await page.getByRole("button", { name: "Save progress" }).click();
  await expect(page.getByText("Event draft progress saved")).toBeVisible();
  await page.reload();
  await expect(zone).toHaveValue("Europe/London");
  await expect(start).toHaveValue(/09:00$/);
  await expect(end).toHaveValue(/17:00$/);

  await zone.fill("UTC");
  await page.getByLabel("Clarification answers").fill("Keep the manually reviewed event details.");
  await page.getByRole("button", { name: "Update AI draft" }).click();
  await expect(page.getByText("Event draft updated")).toBeVisible();
  const saved = (await (await request.get(path, { headers })).json()).draft;
  expect(saved.timezone).toBe("UTC");
  expect(Date.parse(saved.starts_at)).toBe(Date.parse("2027-05-20T09:00:00Z"));
  expect(Date.parse(saved.ends_at)).toBe(Date.parse("2027-05-20T17:00:00Z"));
  await page.reload();
  await expect(zone).toHaveValue("UTC");
  await expect(start).toHaveValue(/09:00$/);
});

test("requires confirmation of a suggested time zone without asking for activity placement", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Run the time zone confirmation journey once.");
  const headers = await signIn(page, request, "draft-zone-confirmation");
  const response = await request.post("/api/v1/event-drafts/interpret", { headers, data: { text: "Plan a conference." } });
  const { id, version } = await response.json();
  const draft = await request.patch(`/api/v1/event-drafts/${id}`, { headers, data: { base_version: version, draft: {
    name: "Teaching conference", venue: "Rotterdam, Netherlands", timezone_suggestion: "Europe/Amsterdam",
    local_starts_at: "2027-05-20T09:00:00", local_ends_at: "2027-05-20T18:00:00",
    activities: [{ draft_id: "welcome", title: "Welcome session", duration_minutes: 45 }],
    resource_placeholders: [{ draft_id: "studio", name: "Studio", kind: "ROOM", capacity: 75 }],
    planning_rules: { constraints: [{ activity_id: "welcome", preferred_room_id: "studio" }] },
    clarification_questions: ["What time should the welcome session start?", "Which room should the activity use?"],
  } } });
  expect(draft.ok()).toBeTruthy();
  await page.goto(`/events/new?draft=${id}`);
  await expect(page.getByText(/What time should|Which room should/)).toHaveCount(0);
  await expect(page.getByLabel("Time zone", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Start in event time zone", { exact: true })).toHaveValue(/09:00$/);
  await page.getByRole("button", { name: "Use suggested time zone Europe/Amsterdam" }).click();
  await expect(page.getByLabel("Time zone", { exact: true })).toHaveValue("Europe/Amsterdam");
  await page.getByRole("button", { name: "Save progress" }).click();
  await expect(page.getByText("Event draft progress saved")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Time zone", { exact: true })).toHaveValue("Europe/Amsterdam");
  await expect(page.getByLabel("Start in event time zone", { exact: true })).toHaveValue(/09:00$/);
  for (let step = 0; step < 4; step++) await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Optional scheduling preferences" })).toBeVisible();
  await page.getByRole("button", { name: "Create draft", exact: true }).click();
  await expect(page).toHaveURL(/\/events\/[^/]+\/schedule$/);
  const root = new URL(page.url()).pathname.replace(/\/schedule$/, "");
  const snapshot = await (await request.get(`/api/v1${root}/snapshot`, { headers })).json();
  expect(snapshot.resources).toEqual([]);
  expect(snapshot.activities[0].starts_at).toBeNull();
  expect(snapshot.planning_rules.preferences).toEqual(["Prefer Studio for Welcome session if available."]);
});

test("removes outdated recovery plans from the incident queue, Overview and direct links", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Run the stale-plan journey once.");
  test.setTimeout(70_000);
  const headers = await signIn(page, request, "stale-plan");
  const created = await request.post("/api/v1/events", { headers, data: {
    name: "Conference recovery review", timezone: "UTC", starts_at: "2027-05-20T09:00:00Z", ends_at: "2027-05-20T17:00:00Z",
    resources: [{ code: "MAIN", name: "Main Hall", kind: "ROOM", capacity: 200 }],
  } });
  expect(created.ok()).toBeTruthy();
  const event = await created.json();
  const path = `/events/${event.id}`;
  const snapshot = await (await request.get(`/api/v1${path}/snapshot`, { headers })).json();
  const activity = await request.post(`/api/v1${path}/activities`, {
    headers: { ...headers, "If-Match": String(event.version) }, data: {
      code: "OPENING", title: "Opening Keynote", room_id: snapshot.resources[0].id,
      starts_at: "2027-05-20T10:00:00Z", ends_at: "2027-05-20T11:00:00Z",
    },
  });
  expect(activity.ok()).toBeTruthy();
  const report = await request.post(`/api/v1${path}/incidents`, { headers, data: {
    raw_text: "The Opening Keynote speaker will arrive 30 minutes late.",
  } });
  expect(report.ok()).toBeTruthy();
  const { id } = await report.json();
  const interpretation = await request.post(`/api/v1/incidents/${id}/interpret`, { headers });
  expect(interpretation.ok()).toBeTruthy();
  const { incident } = await interpretation.json();
  const baseVersion = incident.interpretation_version;
  const confirm = await request.post(`/api/v1/incidents/${id}/confirm`, { headers, data: {
    base_version: baseVersion, facts: incident.interpretation,
  } });
  expect(confirm.ok()).toBeTruthy();
  const plans = await request.post(`/api/v1/incidents/${id}/generate`, { headers });
  expect(plans.ok()).toBeTruthy();
  expect((await plans.json()).proposals.length).toBeGreaterThan(0);

  await page.goto(`${path}/incidents/${id}/plans`);
  await expect(page.getByRole("button", { name: "Review and approve" })).toBeEnabled();
  const updated = await request.patch(`/api/v1${path}`, {
    headers: { ...headers, "If-Match": String(baseVersion) }, data: { name: "Updated conference recovery review" },
  });
  expect(updated.ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Review incident" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Analyze report", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Review and approve" })).toHaveCount(0);

  await page.getByRole("link", { name: "All incidents", exact: true }).click();
  await expect(page.getByRole("button", { name: "0 Plans ready" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Incident reports" }).getByText("Plans need refresh")).toBeVisible();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("region", { name: "Needs attention" }).getByText("Plans need refresh")).toBeVisible();
});

test("keeps reviewed availability and resource requirements through draft reload and event creation", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Run the draft resource journey once.");
  test.setTimeout(65_000);
  const headers = await signIn(page, request, "draft-availability");
  const response = await request.post("/api/v1/event-drafts/interpret", { headers, data: { text: "Plan a conference in April." } });
  expect(response.ok()).toBeTruthy();
  const { id, version } = await response.json();
  const draft = await request.patch(`/api/v1/event-drafts/${id}`, { headers, data: { base_version: version, draft: {
    name: "A conference with shift windows", timezone: "Asia/Jerusalem", starts_at: "2027-04-12T06:00:00Z", ends_at: "2027-04-12T14:00:00Z",
    resource_placeholders: [
      { draft_id: "hall", name: "Studio", kind: "ROOM", capacity: 120, capabilities: ["projector"], availability: [{ start: "2027-04-12T06:00:00Z", end: "2027-04-12T10:00:00Z" }] },
      { draft_id: "av", name: "Operator", kind: "STAFF", roles: ["AV technician"] },
    ],
    activities: [{ draft_id: "session", title: "Opening session", duration_minutes: 60, attendance: 100, requirements: ["projector"],
      resource_requirements: [{ kind: "STAFF", role: "AV technician", units: 1 }] }],
  } } });
  expect(draft.ok(), draft.ok() ? undefined : await draft.text()).toBeTruthy();

  await page.goto(`/events/new?draft=${id}`);
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  await expect(page.getByText("0 of 1 confirmed", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Window start", { exact: true })).toHaveValue(/09:00$/);
  await expect(page.getByLabel("Window end", { exact: true })).toHaveValue(/13:00$/);
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  await expect(page.getByRole("checkbox", { name: "Include in event" })).toBeChecked();
  await page.getByRole("button", { name: "Save progress" }).click();
  await expect(page.getByText("Event draft progress saved", { exact: true })).toBeVisible();
  await page.reload();
  await next.click();
  await expect(page.getByRole("checkbox", { name: "Include in event" })).toBeChecked();
  await expect(page.getByLabel("Window end", { exact: true })).toHaveValue(/13:00$/);
  await next.click();
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  await next.click();
  await expect(page.getByLabel("Required room features", { exact: true })).toHaveValue("projector");
  await expect(page.getByRole("textbox", { name: "Role", exact: true })).toHaveValue("AV technician");
  await next.click();
  await page.getByRole("button", { name: "Create draft", exact: true }).click();
  await expect(page).toHaveURL(/\/events\/[^/]+\/schedule$/);
  await expect(page.getByRole("button", { name: "1 unscheduled", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Conflicts \(/ })).toHaveCount(0);
  const root = new URL(page.url()).pathname.replace(/\/schedule$/, "");
  const snapshot = await (await request.get(`/api/v1${root}/snapshot`, { headers })).json();
  expect(snapshot.resources.find((resource: { name: string }) => resource.name === "Studio").availability[0].end).toBe("2027-04-12T10:00:00Z");
  expect(snapshot.activities[0].resource_requirements[0].role).toBe("AV technician");
});

test("reviews missing gap requirements and rejects a recovery that cannot honor them", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Run the incident constraint journey once.");
  test.setTimeout(70_000);
  const headers = await signIn(page, request, "required-gap");
  const saved = await request.post("/api/v1/events", { headers, data: {
    name: "Gap requirement review", timezone: "UTC", starts_at: "2027-05-20T09:00:00Z", ends_at: "2027-05-20T13:00:00Z",
    resources: [{ code: "ROOM-A", name: "Room A", kind: "ROOM", capacity: 200 }, { code: "ROOM-B", name: "Room B", kind: "ROOM", capacity: 200 }],
  } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const event = await saved.json();
  const path = `/events/${event.id}`;
  const snapshot = await (await request.get(`/api/v1${path}/snapshot`, { headers })).json();
  const slots = [
    { title: "Opening Keynote", code: "KEY", starts_at: "2027-05-20T10:00:00Z", ends_at: "2027-05-20T10:30:00Z", locked: false },
    { title: "Expert Panel", code: "PANEL", starts_at: "2027-05-20T11:00:00Z", ends_at: "2027-05-20T11:30:00Z", locked: true },
  ];
  for (const [index, slot] of slots.entries()) {
    const entry = await request.post(`/api/v1${path}/activities`, {
      headers: { ...headers, "If-Match": String(event.version + index) }, data: { ...slot, room_id: snapshot.resources[index].id },
    });
    expect(entry.ok(), await entry.text()).toBeTruthy();
  }
  const reported = await request.post(`/api/v1${path}/incidents`, { headers, data: {
    raw_text: "The Opening Keynote speaker is 20 minutes late. The Expert Panel must stay fixed. A gap of at least 15 minutes between the end of the Opening Keynote and the start of the Expert Panel is mandatory.",
  } });
  expect(reported.ok()).toBeTruthy();
  const incident = await reported.json();
  await page.goto(`${path}/incidents/${incident.id}`);
  await page.getByRole("button", { name: "Analyze report", exact: true }).click();
  await expect(page.getByText(/Review the required time gap/)).toBeVisible();
  await page.getByRole("combobox", { name: "Incident type", exact: true }).selectOption({ label: "Speaker delay" });
  await page.getByRole("combobox", { name: "Affected activity", exact: true }).selectOption({ label: "Opening Keynote" });
  await page.getByRole("spinbutton", { name: "Delay in minutes", exact: true }).fill("20");
  await page.getByRole("button", { name: "Add required gap" }).click();
  await page.getByRole("combobox", { name: "Finishes first", exact: true }).selectOption({ label: "Opening Keynote" });
  await page.getByRole("combobox", { name: "Starts after", exact: true }).selectOption({ label: "Expert Panel" });
  await page.getByRole("spinbutton", { name: "Minimum gap in minutes", exact: true }).fill("15");
  await expect(page.getByText(/Opening Keynote must finish before Expert Panel starts, with at least 15 minutes/)).toBeVisible();
  await page.getByRole("button", { name: "Confirm facts" }).click();
  await page.getByRole("button", { name: "Find recovery plans" }).click();
  await expect(page.getByText("NO FEASIBLE SOLUTION", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review and approve" })).toHaveCount(0);

  const stored = await request.patch(`/api/v1${path}/planning-rules`, {
    headers: { ...headers, "If-Match": String(event.version + slots.length) }, data: { minimum_room_gap_minutes: 5 },
  });
  expect(stored.ok(), await stored.text()).toBeTruthy();
  await page.goto(`${path}/schedule`);
  await page.getByText("Saved scheduling requirements", { exact: true }).click();
  await expect(page.getByText("Allow at least 5 minutes between bookings in each room.")).toBeVisible();
  await page.getByRole("button", { name: "Remove requirement", exact: true }).click();
  await page.getByRole("dialog", { name: "Remove saved requirement?" }).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Saved requirement removed")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Saved scheduling requirements", { exact: true })).toHaveCount(0);
});
