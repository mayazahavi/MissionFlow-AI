import { expect, test } from "@playwright/test";

test("My Events shows stable topic covers and scannable event details", async ({ page, request }, testInfo) => {
  const password = "PortfolioReview123!";
  const auth = await request.post("/api/v1/auth/register", { data: {
    full_name: "Portfolio Manager", email: `portfolio-${testInfo.project.name}-${Date.now()}@example.com`,
    password, password_confirmation: password,
  } });
  expect(auth.ok()).toBeTruthy();
  const { access_token: token } = await auth.json();
  const events = [
    { name: "Artificial Intelligence Forum", venue: { name: "Harbor Center" }, expected_attendance: 120 },
    { name: "Technology Expo", description: "כנס מקצועי בנושא אבטחת מידע.", expected_attendance: 80 },
    { name: "Community Gathering" },
  ];
  for (const event of events) {
    const result = await request.post("/api/v1/events", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        ...event, timezone: "Asia/Jerusalem",
        starts_at: "2027-01-14T22:15:00Z", ends_at: "2027-01-15T03:15:00Z",
      },
    });
    expect(result.ok()).toBeTruthy();
  }
  await page.addInitScript(value => sessionStorage.setItem("missionflow_token", value), token);
  await page.goto("/events");
  const card = (name: string) => page.getByRole("article", { name });
  const ai = card(events[0].name);
  const cyber = card(events[1].name);
  const generic = card(events[2].name);
  await expect(ai.locator("img")).toHaveAttribute("src", "/imagery/event-ai.jpg");
  await expect(cyber.locator("img")).toHaveAttribute("src", "/imagery/event-cyber.jpg");
  await expect(ai.getByText("Illustrative cover")).toBeVisible();
  await expect(ai.getByText("Fri, Jan 15, 2027", { exact: true })).toBeVisible();
  await expect(ai.getByText("120 expected attendees", { exact: true })).toBeVisible();
  await expect(generic.getByText(/expected/)).toHaveCount(0);
  const genericCover = await generic.locator("img").getAttribute("src");
  await page.reload();
  await expect(generic.locator("img")).toHaveAttribute("src", genericCover!);
  await expect.poll(() => ai.locator("img").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.screenshot({ path: testInfo.outputPath("portfolio.png"), fullPage: true });

  const search = page.getByRole("textbox", { name: "Search events" });
  await search.fill("Harbor");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(ai).toBeVisible();
  await search.clear();
  await page.getByRole("button", { name: "Ready 0" }).click();
  await expect(page.getByRole("heading", { name: "No matching events" })).toBeVisible();
  await page.getByRole("button", { name: "All 3" }).click();
  await page.setViewportSize({ width: 360, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("portfolio-phone.png"), fullPage: true });
  await ai.getByRole("link", { name: "Open event" }).click();
  await expect(page).toHaveURL(/\/overview$/);
});
