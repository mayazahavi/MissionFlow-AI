import { expect, test } from "@playwright/test";

test.use({ locale: "he-IL", timezoneId: "Asia/Jerusalem" });

test("auth shows inline English errors and the calendar stays English under Hebrew locale", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium" && process.env.MISSIONFLOW_E2E_ROUND6 !== "1", "Run the Hebrew locale journey once in the shared suite.");
  await page.goto("/login");
  const email = page.getByRole("textbox", { name: "Email address", exact: true });
  const password = page.getByLabel("Password", { exact: true });
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAccessibleDescription("Enter your email address.");
  await expect(password).toHaveAccessibleDescription("Enter your password.");
  await expect(page.getByText("Enter your email address.", { exact: true })).toBeVisible();
  await expect(page.getByText("Enter your password.", { exact: true })).toBeVisible();
  await email.fill("bad-address");
  await expect(email).toHaveAccessibleDescription("Enter a valid email address.");
  await page.screenshot({ path: testInfo.outputPath("english-login-validation.png") });

  await page.getByRole("link", { name: "Create an account", exact: true }).click();
  await page.getByLabel("Full name").fill("English UI Check");
  await email.fill(`locale-${Date.now()}@example.com`);
  await password.fill("ValidTestPassword123!");
  await page.getByLabel("Confirm password", { exact: true }).fill("AnotherPassword123!");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByLabel("Confirm password", { exact: true })).toHaveAccessibleDescription("The passwords must match.");
  await page.getByLabel("Confirm password", { exact: true }).fill("ValidTestPassword123!");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Account created", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Create your first event" }).click();
  await page.getByRole("textbox", { name: "Event name", exact: true }).fill("Calendar review");
  const start = page.getByRole("textbox", { name: "Start in event time zone", exact: true });
  await start.fill("2026-12-20 17:30");
  await page.getByRole("button", { name: "Open calendar for Start in event time zone" }).click();
  const calendar = page.getByRole("dialog", { name: "Start in event time zone" });
  await expect(calendar.getByText("December 2026", { exact: true })).toBeVisible();
  await expect(calendar.getByText("Mon", { exact: true })).toBeVisible();
  await expect(calendar.getByRole("button", { name: "Sunday, 20 December 2026" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(calendar.getByRole("button", { name: "Monday, 21 December 2026" })).toBeFocused();
  await calendar.getByRole("button", { name: "Monday, 21 December 2026" }).press("Enter");
  await calendar.getByLabel("Hour").selectOption("18");
  await calendar.getByLabel("Minute").selectOption("15");
  await page.screenshot({ path: testInfo.outputPath("english-calendar.png") });
  await calendar.getByRole("button", { name: "Apply" }).click();
  await expect(start).toHaveValue("2026-12-21 18:15");
  const end = page.getByRole("textbox", { name: "End in event time zone", exact: true });
  await end.fill("2026-12-21 17:00");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(end).toHaveAccessibleDescription("Choose an end time after the start time.");
  await end.fill("2026-12-21 19:00");
  const stepRows = await page.getByRole("list", { name: "Progress" }).getByRole("listitem").evaluateAll(steps => steps.map(step => step.getBoundingClientRect().top));
  expect(new Set(stepRows).size).toBe(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath("event-form.png"), fullPage: true });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Rooms", exact: true })).toBeVisible();
});

test("short timeline activities stay readable without extending their duration", async ({ page, request }, testInfo) => {
  test.setTimeout(60_000);
  const email = `timeline-${Date.now()}@example.com`;
  const password = "ValidTestPassword123!";
  const auth = await request.post("/api/v1/auth/register", { data: {
    full_name: "Timeline Reviewer", email, password, password_confirmation: password,
  } });
  expect(auth.ok()).toBeTruthy();
  const { access_token: token } = await auth.json();
  const headers = { Authorization: `Bearer ${token}` };
  const eventResponse = await request.post("/api/v1/events", { headers, data: {
    name: "Operations Summit",
    starts_at: "2027-05-20T17:22:00Z", ends_at: "2027-05-20T21:00:00Z", timezone: "UTC",
    resources: [{ name: "Main Hall", kind: "ROOM", code: "MAIN", capacity: 300 },
      { name: "Room A", kind: "ROOM", code: "ROOM-A", capacity: 120 },
      { name: "Room B", kind: "ROOM", code: "ROOM-B", capacity: 80 }],
  } });
  expect(eventResponse.ok()).toBeTruthy();
  const event = await eventResponse.json();
  const snapshot = await (await request.get(`/api/v1/events/${event.id}/snapshot`, { headers })).json();
  const entries = [
    { title: "Opening Remarks", code: "INTRO", room: "MAIN", from: "17:30", to: "17:34" },
    { title: "Speaker Handoff", code: "HANDOFF", room: "MAIN", from: "17:34", to: "17:37" },
    { title: "Opening Keynote", code: "KEYNOTE", room: "MAIN", from: "17:37", to: "18:37" },
    { title: "Cybersecurity Panel", code: "PANEL", room: "ROOM-A", from: "18:00", to: "18:45" },
    { title: "Closing Note", code: "OUTRO", room: "MAIN", from: "20:57", to: "21:00" },
  ];
  for (const [index, item] of entries.entries()) {
    const response = await request.post(`/api/v1/events/${event.id}/activities`, {
      headers: { ...headers, "If-Match": String(event.version + index) },
      data: { title: item.title, code: item.code, room_id: snapshot.resources.find((room: { code: string }) => room.code === item.room).id,
        starts_at: `2027-05-20T${item.from}:00Z`, ends_at: `2027-05-20T${item.to}:00Z` },
    });
    expect(response.ok()).toBeTruthy();
  }
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "My Events", exact: true })).toBeVisible();
  await page.goto(`/events/${event.id}/schedule`);
  await page.getByRole("heading", { name: "Schedule", exact: true }).hover();

  const short = page.getByRole("button", { name: "Opening Remarks, 17:30–17:34" });
  const handoff = page.getByRole("button", { name: "Speaker Handoff, 17:34–17:37" });
  const close = page.getByRole("button", { name: "Closing Note, 20:57–21:00" });
  const keynote = page.getByRole("button", { name: "Opening Keynote, 17:37–18:37" });
  await expect(short).toHaveAttribute("data-compact", "true");
  await expect(keynote).toHaveAttribute("data-compact", "false");
  await expect(close).toBeVisible();
  const firstBounds = (await short.boundingBox())!;
  const handoffBounds = (await handoff.boundingBox())!;
  const closeBounds = (await close.boundingBox())!;
  const track = close.locator("xpath=..");
  const trackBounds = (await track.boundingBox())!;
  expect(Math.abs(firstBounds.width - trackBounds.width * 4 / 218)).toBeLessThan(1);
  expect(Math.abs(firstBounds.x - (trackBounds.x + trackBounds.width * 8 / 218))).toBeLessThan(1);
  expect(Math.abs(handoffBounds.x - (firstBounds.x + firstBounds.width))).toBeLessThan(1);
  expect(Math.abs(handoffBounds.y - firstBounds.y)).toBeLessThan(1);
  expect(Math.abs(closeBounds.x + closeBounds.width - (trackBounds.x + trackBounds.width))).toBeLessThan(1);
  expect(closeBounds.x + closeBounds.width).toBeLessThanOrEqual(trackBounds.x + trackBounds.width + 1);
  for (const [button, title, time] of [
    [short, "Opening Remarks", "17:30–17:34"], [handoff, "Speaker Handoff", "17:34–17:37"],
    [close, "Closing Note", "20:57–21:00"], [keynote, "Opening Keynote", "17:37–18:37"],
  ] as const) {
    const label = button.locator(".schedule-block-copy");
    await expect(label.getByText(title, { exact: true })).toBeVisible();
    await expect(label.getByText(time, { exact: true })).toBeVisible();
    await expect(button.locator(".schedule-block-tooltip")).toBeHidden();
  }
  const keynoteBounds = (await keynote.boundingBox())!;
  const firstCaption = (await short.locator(".schedule-block-caption").boundingBox())!;
  const handoffCaption = (await handoff.locator(".schedule-block-caption").boundingBox())!;
  const closeCaption = (await close.locator(".schedule-block-caption").boundingBox())!;
  expect(firstCaption.y).toBeGreaterThanOrEqual(keynoteBounds.y + keynoteBounds.height);
  expect(handoffCaption.y).toBeGreaterThanOrEqual(firstCaption.y + firstCaption.height);
  expect(closeCaption.x + closeCaption.width).toBeLessThanOrEqual(trackBounds.x + trackBounds.width + 1);
  await short.focus();
  await expect(short.locator(".schedule-block-tooltip")).toBeVisible();
  const zoom = page.getByRole("slider", { name: "Zoom" });
  await zoom.focus();
  await zoom.press("End");
  const zoomed = (await track.boundingBox())!;
  expect(zoomed.width).toBeGreaterThan(trackBounds.width);
  expect(Math.abs((await short.boundingBox())!.width - zoomed.width * 4 / 218)).toBeLessThan(1);
  await zoom.press("Home");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  await page.screenshot({ path: testInfo.outputPath("schedule-timeline.png"), fullPage: true });
  await short.click();
  await expect(page.getByRole("dialog", { name: "Activity details" })).toBeVisible();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Opening Remarks");

  await page.goto(`/events/${event.id}/overview`);
  const eventBanner = page.getByRole("main").locator(".workspace-banner");
  await expect(eventBanner.getByRole("heading", { name: "Operations Summit", exact: true })).toBeVisible();
  await expect(eventBanner.getByText(/May 20/)).toBeVisible();
  await expect(eventBanner.getByText("UTC", { exact: true })).toBeVisible();
  if (testInfo.project.name === "tablet") await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  await page.screenshot({ path: testInfo.outputPath("event-overview.png"), fullPage: true });

  if (testInfo.project.name !== "chromium") return;
  const incidentResponse = await request.post(`/api/v1/events/${event.id}/incidents`, { headers, data: { raw_text: "The main room cannot be used." } });
  expect(incidentResponse.ok()).toBeTruthy();
  const incident = await incidentResponse.json();
  const root = `/api/v1/incidents/${incident.id}`;
  const interpreted = await request.post(`${root}/interpret`, { headers });
  expect(interpreted.ok()).toBeTruthy();
  const { incident: reviewed } = await interpreted.json();
  const main = snapshot.resources.find((room: { code: string }) => room.code === "MAIN");
  const confirmed = await request.post(`${root}/confirm`, { headers, data: { base_version: reviewed.interpretation_version, facts: {
    type: "ROOM_UNAVAILABLE", unavailability: { resource_id: main.id, starts_at: "2027-05-20T17:30:00Z", ends_at: "2027-05-20T17:35:00Z" },
  } } });
  expect(confirmed.ok()).toBeTruthy();
  const generated = await request.post(`${root}/generate`, { headers });
  expect(generated.ok()).toBeTruthy();
  const [proposal] = (await generated.json()).proposals;
  const approved = await request.post(`/api/v1/proposals/${proposal.id}/approve`, { headers, data: { base_version: proposal.base_version } });
  expect(approved.ok()).toBeTruthy();

  await page.goto(`/events/${event.id}/schedule`);
  await expect(page.getByRole("heading", { name: "Approved outages" })).toBeVisible();
  const timeline = (await page.locator(".timeline-panel").boundingBox())!;
  const outages = (await page.locator(".schedule-outages").boundingBox())!;
  expect(outages.y).toBeGreaterThanOrEqual(timeline.y + timeline.height - 1);
  await expect(page.getByTitle("Main Hall unavailable 17:30–17:35")).toBeVisible();
  await page.goto(`/events/${event.id}/resources?resource=${main.id}`);
  await expect(page.getByRole("dialog", { name: "Main Hall" }).getByRole("heading", { name: "Approved outages" })).toBeVisible();
  await page.getByRole("button", { name: "Restore availability" }).click();
  await expect(page.getByText("Resource restored", { exact: true }).first()).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await page.goto(`/events/${event.id}/schedule`);
  await expect(page.getByRole("heading", { name: "Room timeline" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Approved outages" })).toHaveCount(0);
});
