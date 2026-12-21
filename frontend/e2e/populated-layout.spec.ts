import { expect, test } from "@playwright/test";

test("populated screens and drawers stay readable across viewport sizes", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "The check sets all viewport sizes explicitly.");
  test.setTimeout(150_000);
  const email = `layout-${Date.now()}@example.com`;
  const password = "LayoutReview2027!";
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const auth = await request.post("/api/v1/auth/register", { data: {
    full_name: "Conference Layout Reviewer", email, password, password_confirmation: password,
  } });
  expect(auth.ok()).toBeTruthy();
  const { access_token: token } = await auth.json();
  const headers = { Authorization: `Bearer ${token}` };
  const name = "International Conference on Accessible Event Operations and Sustainable Technology";
  const hall = "Main auditorium for the international technology summit";
  const description = "A working conference about accessible scheduling and event operations. ".repeat(18).trim();
  const saved = await request.post("/api/v1/events", { headers, data: {
    name, description, timezone: "Asia/Jerusalem", starts_at: "2027-11-15T08:00:00Z", ends_at: "2027-11-15T17:00:00Z",
    venue: { name: "North Wing of the International Convention and Exhibition Centre" },
    expected_attendance: 280,
    resources: [{ code: "HALL", name: hall, kind: "ROOM", capacity: 320 },
      { code: "STUDIO", name: "Studio B", kind: "ROOM", capacity: 100 },
      { code: "AV", name: "Audio and Accessibility Lead", kind: "STAFF", capabilities: ["Audio production", "Assistive listening"] },
      { code: "PROJ", name: "Portable projection equipment", kind: "EQUIPMENT", quantity: 3 }],
  } });
  expect(saved.ok()).toBeTruthy();
  const event = await saved.json();
  const root = `/events/${event.id}`;
  const snapshot = await (await request.get(`/api/v1${root}/snapshot`, { headers })).json();
  const hallId = snapshot.resources.find((room: { code: string }) => room.code === "HALL")?.id;
  expect(hallId).toBeTruthy();
  const activity = await request.post(`/api/v1${root}/activities`, {
    headers: { ...headers, "If-Match": String(event.version) }, data: {
      title: "Opening keynote on inclusive event operations and large-scale live production",
      code: "OPEN", starts_at: "2027-11-15T08:15:00Z", ends_at: "2027-11-15T09:15:00Z", room_id: hallId,
    },
  });
  expect(activity.ok(), activity.ok() ? undefined : await activity.text()).toBeTruthy();
  const { id: activityId } = await activity.json();
  const longReport = "The projection system in the main auditorium stopped responding during rehearsal. " +
    "Keep the keynote and the panel on their published times while the team checks the equipment. ".repeat(10);
  let reportId = "";
  for (const raw_text of [longReport, "נדרש לשנות את סידור ההגברה באולם הראשי לפני הרצאת הפתיחה.", "The opening speaker will arrive twenty minutes late."]) {
    const response = await request.post(`/api/v1${root}/incidents`, { headers, data: { raw_text } });
    expect(response.ok()).toBeTruthy();
    if (!reportId) reportId = (await response.json()).id;
  }
  const recent = await (await request.get(`/api/v1${root}/history`, { headers })).json();
  const created = recent.find((row: { action: string }) => row.action === "EVENT_CREATED");

  const fits = () => expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

  for (const [label, viewport] of Object.entries({ desktop: { width: 1280, height: 550 }, phone: { width: 360, height: 640 } })) {
    await page.setViewportSize(viewport);
    for (const [route, heading] of [["/", "Plan the event. Run the show."], ["/login", "Sign in"], ["/register", "Create your account"]]) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeInViewport();
      await fits();
      await page.screenshot({ path: testInfo.outputPath(`${label}-public-${route.slice(1) || "home"}.png`) });
    }
  }
  await page.addInitScript(value => sessionStorage.setItem("missionflow_token", value), token);
  const routes = [
    ["/events", "My Events", "portfolio"], ["/events/new", "Create Event", "create"],
    [`${root}/overview`, name, "overview"], [`${root}/schedule`, "Schedule", "schedule"],
    [`${root}/resources`, "Resources", "resources"], [`${root}/incidents`, "Incidents", "incidents"],
    [`${root}/incidents/report`, "Report incident", "report"], [`${root}/incidents/${reportId}`, "Review incident", "review"],
    [`${root}/simulations`, "Simulations", "simulations"], [`${root}/history`, "History", "history"], [`${root}/settings`, "Event settings", "settings"],
  ];

  for (const [label, viewport] of Object.entries({ desktop: { width: 1280, height: 550 }, tablet: { width: 820, height: 740 }, phone: { width: 360, height: 640 } })) {
    await page.setViewportSize(viewport);
    for (const [route, heading, screen] of routes) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeInViewport();
      await fits();
      if (screen === "schedule") {
        const schedule = page.locator(".timeline-panel");
        await expect(schedule).toBeVisible();
        await expect(schedule.getByLabel("Day", { exact: true })).toBeVisible();
        const planner = (await page.locator(".workspace-ai-strip").boundingBox())!;
        const timeline = (await schedule.boundingBox())!;
        const supportingDetails = (await page.locator(".schedule-support").boundingBox())!;
        expect(timeline.y).toBeGreaterThanOrEqual(planner.y + planner.height - 1);
        expect(supportingDetails.y).toBeGreaterThanOrEqual(timeline.y + timeline.height - 1);
      }
      if (screen === "report" && label === "desktop") {
        await expect(page.getByRole("button", { name: "Save and review", exact: true })).toBeInViewport({ ratio: 1 });
      }
      if (screen === "incidents") {
        const queue = page.getByRole("list", { name: "Incident reports" });
        await expect(queue.getByRole("listitem")).toHaveCount(3);
        await expect(queue.getByText(/Keep the keynote and the panel/)).toHaveCount(0);
        await expect(queue.getByRole("link", { name: /נדרש לשנות.*Review report/ })).toBeVisible();
        await expect(page.getByRole("button", { name: "3 Needs attention" })).toBeInViewport();
        const row = queue.getByRole("link", { name: /projection system/ });
        expect((await row.boundingBox())?.height).toBeLessThanOrEqual(114);
        if (label === "desktop") {
          await page.getByRole("button", { name: "0 Resolved" }).click();
          await expect(page.getByText("No matching incidents")).toBeVisible();
          await page.getByRole("button", { name: "Clear filters" }).click();
          await page.getByRole("textbox", { name: "Search incidents" }).fill("Keep the keynote and the panel");
          await expect(queue.getByRole("listitem")).toHaveCount(1);
          await expect(row).toHaveAttribute("href", `${root}/incidents/${reportId}`);
          await page.getByRole("textbox", { name: "Search incidents" }).clear();
        }
      }
      if (screen === "overview") {
        const metrics = page.getByRole("list", { name: "Event counts" });
        await expect(metrics).toBeInViewport();
        await expect(metrics.getByRole("link", { name: /Scheduled activities.*1/ })).toHaveAttribute("href", `${root}/schedule`);
        await expect(metrics.getByRole("link", { name: /Open incidents.*3/ })).toHaveAttribute("href", `${root}/incidents`);
        await expect(metrics.getByRole("link", { name: /Active resources.*4.*2 rooms/ })).toHaveAttribute("href", `${root}/resources`);
        const resourceChart = page.getByRole("region", { name: "Resource setup" });
        await expect(resourceChart.locator("dl > div")).toHaveCount(3);
        await expect(resourceChart.locator("dl > div").filter({ hasText: "Rooms" })).toContainText(/Rooms\s*2/);
        await expect(resourceChart.locator("dl > div").filter({ hasText: "Staff" })).toContainText(/Staff\s*1/);
        await expect(resourceChart.locator("dl > div").filter({ hasText: "Equipment" })).toContainText(/Equipment\s*1/);
        const scheduleStatus = page.getByRole("region", { name: "Schedule status" });
        await expect(scheduleStatus.locator("dl > div").filter({ has: page.getByText("Scheduled", { exact: true }) })).toContainText(/Scheduled\s*1/);
        await expect(scheduleStatus.locator("dl > div").filter({ has: page.getByText("Unscheduled", { exact: true }) })).toContainText(/Unscheduled\s*0/);
        const attention = page.getByRole("region", { name: "Needs attention" });
        const readiness = page.getByRole("region", { name: "Event readiness" });
        await expect(attention.getByRole("link", { name: /Review incident/ })).toHaveCount(1);
        await expect(attention.getByText(longReport)).toHaveCount(0);
  await expect(readiness.getByText("5 / 6 checks complete")).toBeVisible();
        await expect(readiness.getByRole("link", { name: "Rooms configured, complete" })).toBeHidden();
        const latestChange = page.getByRole("region", { name: "Latest change" });
        await expect(latestChange.getByRole("link", { name: /Activity created.*Opening keynote/i })).toBeVisible();
        await expect(latestChange.locator("time[datetime]")).toHaveCount(1);
        await expect(page.getByRole("group", { name: "Room schedule timeline" })).toHaveCount(0);
        if (label === "desktop") {
          await expect(attention).toBeInViewport();
          await expect(readiness).toBeInViewport();
          const attentionTop = (await attention.boundingBox())!.y;
          const readinessTop = (await readiness.boundingBox())!.y;
          expect(Math.abs(attentionTop - readinessTop)).toBeLessThanOrEqual(1);
          await readiness.getByText("Setup checklist", { exact: true }).click();
          await expect(readiness.getByRole("link", { name: "Rooms configured, complete" })).toHaveAttribute("href", `${root}/resources`);
          await readiness.getByText("Setup checklist", { exact: true }).click();
        }
        if (label === "phone") {
          await expect(page.locator(".workspace-banner-cover")).toBeHidden();
          const size = await page.getByRole("heading", { level: 1 }).evaluate(heading => parseFloat(getComputedStyle(heading).fontSize));
          expect(size).toBeLessThanOrEqual(23);
        }
      }
      if (screen === "create" && label === "phone") {
        await page.getByLabel("Event name", { exact: true }).fill("Draft preview check");
        await page.getByRole("button", { name: "Draft preview" }).click();
        await expect(page.getByRole("complementary", { name: "Draft summary" }).getByText("Draft preview check", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Draft preview" }).click();
      }
      await page.screenshot({ path: testInfo.outputPath(`${label}-${screen}.png`) });
    }
    await page.goto(`${root}/history?audit=${created.id}`);
    const audit = page.getByRole("dialog", { name: "Audit details" });
    await expect(audit.getByText("Event-local time")).toBeVisible();
    await expect(audit.getByText(description, { exact: true })).toBeHidden();
    await expect(audit.getByText("Request ID", { exact: true })).toBeHidden();
    await audit.getByText("Audit references", { exact: true }).click();
    await expect(audit.getByText("Request ID", { exact: true })).toBeVisible();
    await expect(audit.getByText("Technical details", { exact: true })).toHaveCount(0);
    await expect(audit.getByText("Version", { exact: true })).toHaveCount(0);
    await expect(audit.locator("pre")).toHaveCount(0);
    await fits();
    await page.screenshot({ path: testInfo.outputPath(`${label}-audit.png`) });
    await audit.getByText("Description", { exact: true }).click();
    await expect(audit.getByText(description, { exact: true })).toBeVisible();
    await audit.getByText("Description", { exact: true }).click();
    await audit.getByText("Resources (4)", { exact: true }).click();
    await expect(audit.getByText(hall, { exact: true })).toBeVisible();
    await expect(audit.locator(".audit-entity[data-kind='ROOM']")).toHaveCount(2);
    await expect(audit.locator(".audit-entity[data-kind='STAFF']")).toContainText("Assistive listening");
    await expect(audit.locator(".audit-entity[data-kind='EQUIPMENT']")).toContainText(/Quantity\s*3/);
    expect(await audit.locator(".dialog-body").evaluate(body => body.scrollWidth - body.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`${label}-audit-resources.png`) });
    await expect(audit.getByText("Code", { exact: true })).toHaveCount(0);
    await expect(audit.getByRole("button", { name: "Close" })).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(audit).toBeHidden();

    await page.goto(`${root}/resources`);
    for (const category of ["Staff", "Equipment", "Rooms"]) {
      await page.getByRole("button", { name: new RegExp(`^${category} `) }).click();
      await fits();
    }
    await page.getByRole("button", { name: new RegExp(hall) }).click();
    const resource = page.getByRole("dialog", { name: hall, exact: true });
    await expect(resource.getByRole("heading", { name: "Availability" })).toBeVisible();
    await resource.getByRole("button", { name: "Edit resource" }).click();
    await expect(resource.getByLabel("Name", { exact: true })).toHaveValue(hall);
    await fits();
    await page.keyboard.press("Escape");

    await page.goto(`${root}/schedule?activity=${activityId}`);
    const editor = page.getByRole("dialog", { name: "Activity details" });
    await expect(editor.getByLabel("Title", { exact: true })).toBeVisible();
    await expect(editor.getByRole("button", { name: "Close" })).toBeInViewport();
    await fits();
    await page.keyboard.press("Escape");
    if (label === "phone") {
      const timelineButton = page.getByRole("button", { name: "Timeline", exact: true });
      await timelineButton.focus();
      await page.keyboard.press("Enter");
      await expect(timelineButton).toBeFocused();
      const timeline = page.getByRole("region", { name: "Scrollable room timeline" });
      const room = timeline.getByText(hall, { exact: true });
      const left = (await room.boundingBox())!.x;
      await timeline.evaluate(element => { element.scrollLeft = 200; });
      expect(Math.abs((await room.boundingBox())!.x - left)).toBeLessThanOrEqual(2);
      await fits();
    }
  }
  await page.setViewportSize({ width: 1280, height: 550 });
  await page.goto(`${root}/incidents/${reportId}`);
  await page.getByText("Read full report", { exact: true }).click();
  await expect(page.getByText(longReport.trim(), { exact: true })).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.getByRole("link", { name: "History", exact: true }).click();
  await expect(page.getByRole("heading", { name: "History", exact: true })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  const extended = await request.patch(`/api/v1${root}`, {
    headers: { ...headers, "If-Match": String(event.version + 1) },
    data: { ends_at: "2027-11-16T17:00:00Z" },
  });
  expect(extended.ok(), extended.ok() ? undefined : await extended.text()).toBeTruthy();
  const nextDay = await request.post(`/api/v1${root}/activities`, {
    headers: { ...headers, "If-Match": String((await extended.json()).version) }, data: {
      title: "Closing session", code: "CLOSE", starts_at: "2027-11-16T08:00:00Z", ends_at: "2027-11-16T09:00:00Z", room_id: hallId,
    },
  });
  expect(nextDay.ok(), nextDay.ok() ? undefined : await nextDay.text()).toBeTruthy();
  const validated = await request.post(`/api/v1${root}/activities/validate`, { headers });
  expect(validated.ok()).toBeTruthy();
  const transition = async (action: string) => {
    const version = (await (await request.get(`/api/v1${root}/snapshot`, { headers })).json()).event.version;
    const response = await request.post(`/api/v1${root}/${action}`, { headers: { ...headers, "If-Match": String(version) } });
    expect(response.ok(), response.ok() ? undefined : await response.text()).toBeTruthy();
  };
  await transition("activate");
  await page.clock.setFixedTime(new Date("2027-11-15T08:30:00Z"));
  await page.goto(`${root}/overview`);
  const liveSchedule = page.getByRole("region", { name: "Live schedule" });
  await expect(page.getByRole("link", { name: "Report incident", exact: true })).toBeVisible();
  await expect(liveSchedule.getByRole("link", { name: /Opening keynote.*10:15–11:15/ })).toHaveAttribute("href", `${root}/schedule?activity=${activityId}`);
  await expect(liveSchedule.getByRole("link", { name: /Closing session.*Tue, Nov 16.*10:00–11:00/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("desktop-overview-live.png") });
  await transition("complete");
  await transition("archive");
  await page.reload();
  await expect(page.getByRole("region", { name: "Live schedule" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Report incident", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Latest change" }).getByRole("link", { name: /Event archived/ })).toBeVisible();
  await fits();
  expect(errors).toEqual([]);
});
