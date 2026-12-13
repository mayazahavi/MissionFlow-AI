import { expect, test } from "@playwright/test";

test("account and workspace controls fit a short desktop and narrow mobile screen", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "The journey covers desktop and narrow mobile dimensions explicitly.");
  test.setTimeout(75_000);
  const password = "ResponsiveTest123!";
  const email = `responsive-${Date.now()}@example.com`;
  const auth = await request.post("/api/v1/auth/register", { data: {
    full_name: "Responsive Reviewer", email, password, password_confirmation: password,
  } });
  expect(auth.ok()).toBeTruthy();
  const { access_token: token } = await auth.json();
  const headers = { Authorization: `Bearer ${token}` };
  const saved = await request.post("/api/v1/events", { headers, data: {
    name: "Responsive Workspace Review", timezone: "UTC",
    starts_at: "2027-09-20T09:00:00Z", ends_at: "2027-09-20T17:00:00Z",
    resources: [{ code: "HALL", name: "Main Hall", kind: "ROOM", capacity: 200 }],
  } });
  expect(saved.ok()).toBeTruthy();
  const { id } = await saved.json();
  const root = `/events/${id}`;
  const incident = await request.post(`/api/v1${root}/incidents`, { headers, data: { raw_text: "The projector in Main Hall stopped working during setup." } });
  expect(incident.ok()).toBeTruthy();
  const expectNoPageOverflow = () => expect.poll(async () => page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 1093, height: 570 });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Get started", exact: true })).toBeInViewport();
  await page.getByRole("link", { name: "Get started", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page.getByRole("button", { name: "Create account" })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("registration-short-desktop.png") });
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("WrongTestPassword!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("That email and password");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Signed in successfully", { exact: true })).toBeVisible();
  await page.goto("/events/new");
  const actions = page.locator(".wizard-actions");
  await expect(actions).toHaveCSS("position", "static");
  const timezone = page.getByLabel("Time zone", { exact: true });
  await expect(timezone).toBeInViewport({ ratio: 1 });
  expect(await timezone.evaluate(input => {
    const { left, top, width, height } = input.getBoundingClientRect();
    return document.elementFromPoint(left + width / 2, top + height / 2) === input;
  })).toBeTruthy();
  await expectNoPageOverflow();
  await page.screenshot({ path: testInfo.outputPath("create-event-short-desktop.png") });
  await page.locator("summary").filter({ hasText: "Description" }).click();
  const description = page.getByRole("textbox", { name: "Event description" });
  await description.fill("יום עיון למנהלי אירועים");
  const draftSummary = page.getByRole("complementary", { name: "Draft summary" });
  await expect(draftSummary.getByText("יום עיון למנהלי אירועים", { exact: true })).toBeVisible();
  await timezone.fill("UTC");
  await page.getByLabel("Start in event time zone", { exact: true }).fill("2027-09-20 09:00");
  await expect(draftSummary.getByText("2027-09-20 09:00", { exact: true })).toBeVisible();
  await expect(draftSummary.getByText("UTC", { exact: true })).toBeVisible();
  await timezone.fill("Asia/Jerusalem");
  await page.getByLabel("End in event time zone", { exact: true }).fill("2027-09-21 17:00");
  await expect(draftSummary.getByText("2027-09-21 17:00", { exact: true })).toBeVisible();
  await expect(draftSummary.getByText("Asia/Jerusalem", { exact: true })).toBeVisible();
  const continueButton = actions.getByRole("button", { name: "Continue", exact: true });
  await continueButton.scrollIntoViewIfNeeded();
  await expect(continueButton).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(continueButton).not.toBeInViewport();
  await expectNoPageOverflow();
  await page.screenshot({ path: testInfo.outputPath("create-event-phone.png"), fullPage: true });
  await page.setViewportSize({ width: 1093, height: 570 });
  await page.getByRole("button", { name: /Create with AI/ }).click();
  const brief = page.getByRole("textbox", { name: "Event brief" });
  await brief.fill("כנס מקצועי בתל אביב");
  await expect(page.getByRole("button", { name: "Generate event draft" })).toBeEnabled();
  await expect(actions).toHaveCSS("position", "static");

  await page.goto(`${root}/schedule`);
  const collapse = page.getByRole("button", { name: "Collapse navigation" });
  await collapse.click();
  const rail = page.locator("#workspace-navigation");
  expect((await rail.boundingBox())!.width).toBeLessThan(75);
  await expect(page.getByRole("combobox", { name: "Switch event" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Expand navigation" })).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Add activity" }).click();
  const dialog = page.getByRole("dialog", { name: "Add activity" });
  await expect(dialog.getByRole("button", { name: "Add activity" })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText("Dependencies", { exact: true })).toBeVisible();
  await expectNoPageOverflow();
  await page.screenshot({ path: testInfo.outputPath("activity-short-desktop.png") });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();

  await page.setViewportSize({ width: 360, height: 640 });
  const eventPages = ["overview", "schedule", "resources", "incidents", "incidents/report", "simulations", "history", "settings"];
  for (const path of ["/events", "/events/new", ...eventPages.map(section => `${root}/${section}`)]) {
    await page.goto(path);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    if (path === `${root}/incidents`) {
      const reports = page.getByRole("list", { name: "Incident reports" });
      await expect(reports.getByText("The projector in Main Hall stopped working during setup.")).toBeVisible();
      await expect(reports.getByRole("link", { name: /projector in Main Hall.*Review report/ })).toBeVisible();
    }
    await expectNoPageOverflow();
    if (path.startsWith(root)) await page.screenshot({ path: testInfo.outputPath(`workspace-${path.slice(root.length + 1).replaceAll("/", "-")}-phone.png`), fullPage: true });
  }
  const openNavigation = page.getByRole("button", { name: "Open navigation" });
  await openNavigation.click();
  const navigation = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(navigation.getByRole("button", { name: "Close navigation" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(navigation).toBeHidden();
  await expect(openNavigation).toBeFocused();
  await openNavigation.click();
  await navigation.getByRole("link", { name: "Schedule" }).click();
  await expect(page.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible();
  await expectNoPageOverflow();
  await page.screenshot({ path: testInfo.outputPath("schedule-phone.png") });
});
