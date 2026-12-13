import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { Activity, EventSnapshot, Proposal } from "../src/lib/types";

const enabled = process.env.MISSIONFLOW_E2E_ROUND3 === "1";
const live = process.env.MISSIONFLOW_E2E_LIVE_AI === "1";
const liveAnalysisOnly = live && process.env.MISSIONFLOW_E2E_ANALYSIS_ONLY === "1";
const availabilityBrief = "Create an event called Availability Test on April 12, 2027, from 09:00 to 17:00 in Tel Aviv, for 80 attendees. Main Hall has 100 seats and is available only from 09:00 to 13:00. Opening Keynote lasts 60 minutes and has 80 attendees.";
const staffBrief = `Create an event named Staff Availability Test on April 13, 2027, from 09:00 to 17:00 in Tel Aviv, Israel, using the Asia/Jerusalem time zone.

Expected attendance: 80 people.

Room:
- Main Hall: capacity of 100 people, available throughout the event.

Staff:
- Daniel Cohen: AV technician, available only from 09:00 to 12:00.
- No other staff members are available.

Activity:
- Technical Presentation: 60 minutes, 80 attendees, requires one AV technician.

Staff availability is a mandatory scheduling constraint. The activity must be assigned an AV technician for its entire duration.

Do not assign a specific start time yet. The activity will be scheduled later using the AI Schedule Planner.`;
const equipment = "Both Product Demonstration A and Product Demonstration B require one working projector for their entire duration. Preserve their durations, all resource requirements and event hours. Do not cancel either activity.";
const flexible = "Start times and room assignments are flexible. Minimize disruption to the current schedule.";
const reports = {
  delay: "The speaker for the Opening Keynote will arrive 30 minutes late. The Opening Keynote cannot start before 09:30 on March 15, 2027. Keep its original duration of 60 minutes and retain all existing activity requirements, resource constraints, and activity dependencies. Do not cancel any activities. Minimize disruption to the existing schedule.",
  room: "Innovation Room will be unavailable on March 15, 2027, from 10:30 to 12:30 due to a technical issue. All activities must retain their original durations, attendance requirements, room feature requirements, staff requirements, and equipment requirements. Preserve all existing scheduling constraints and activity dependencies. Do not cancel any activities. Minimize disruption to the current schedule.",
  staff: "Sarah Levi, an AV technician, will be unavailable on March 15, 2027, from 09:00 to 14:00. All activities requiring AV technicians must retain their original staff requirements and must be assigned qualified and available staff for their entire duration. Preserve all existing activity durations, room capacity requirements, room features, equipment requirements, scheduling constraints, and activity dependencies. Do not cancel any activities. Minimize disruption to the current schedule.",
  full: `Both Portable Projector units will be unavailable on April 15, 2027, from 10:30 to 13:00. ${equipment} ${flexible}`,
  partial: "Exactly one of the two Portable Projector units will be unavailable on April 15, 2027, from 10:30 to 13:00. The other unit remains operational. Both Product Demonstration A and Product Demonstration B still require exactly one working projector throughout their original 60-minute durations. Start times and room assignments are flexible. Do not cancel either activity. Preserve all existing mandatory requirements and minimize disruption.",
  missing: "One of the speakers will arrive late.",
  impossible: `Both Portable Projector units will be unavailable on April 15, 2027, from 09:00 to 17:00. ${equipment} ${flexible}`,
  locked: `Both Portable Projector units will be unavailable on April 15, 2027, from 10:30 to 13:00. ${equipment} Both activities must remain fixed at their current times and rooms.`,
  combined: "The speaker for the AI Innovation Panel will arrive 30 minutes late on March 15, 2027. The panel cannot start before 11:00. Networking Lunch must remain fixed in Main Hall from 11:15 to 12:15. A minimum gap of 15 minutes is required between the end of the AI Innovation Panel and the start of the Closing Keynote. Preserve all existing activity durations, attendance requirements, room features, staff requirements, equipment requirements, and activity dependencies. All activities except Networking Lunch may be rescheduled as needed. Do not cancel any activities. Minimize disruption to the existing schedule.",
};

async function manager(page: Page, request: APIRequestContext, label: string) {
  const password = "Round3BrowserFixture123!";
  const response = await request.post("/api/v1/auth/register", { data: {
    full_name: "Round 3 Reviewer", email: `${label}-${Date.now()}@example.com`, password, password_confirmation: password,
  } });
  expect(response.status()).toBe(201);
  const { access_token } = await response.json();
  await page.addInitScript(value => sessionStorage.setItem("missionflow_token", value), access_token);
  return { Authorization: `Bearer ${access_token}` };
}

const f1 = [
  ["Opening Keynote", "09:00", "10:00", "MAIN", 150, ["projector", "sound system"], "SARAH"],
  ["AI Innovation Panel", "10:00", "10:45", "MAIN", 90, ["projector"], "DANIEL"],
  ["Cloud Computing Workshop", "10:00", "11:00", "WORK", 50, ["Wi-Fi"], "EMILY"],
  ["Startup Pitch Competition", "10:00", "11:00", "INNOV", 90, ["projector"], "SARAH"],
  ["Networking Lunch", "10:45", "11:45", "MAIN", 150, [], ""],
  ["Cybersecurity Workshop", "11:00", "12:00", "INNOV", 50, ["Wi-Fi"], "EMILY"],
  ["Closing Keynote", "12:00", "12:30", "MAIN", 150, ["projector", "sound system"], "SARAH"],
] as const;
const f1c = [
  ["09:30", "10:30", "MAIN"], ["10:30", "11:15", "MAIN"], ["10:30", "11:30", "WORK"],
  ["12:15", "13:15", "MAIN"], ["11:15", "12:15", "MAIN"], ["11:30", "12:30", "INNOV"], ["13:15", "13:45", "MAIN"],
] as const;

test("E2E-02 F1 live Gemini creates the complex summit from natural language", async ({ page, request }, info) => {
  test.skip(!enabled || !live || info.project.name !== "chromium", "Requires the live Gemini provider.");
  test.setTimeout(130000);
  const headers = await manager(page, request, "f1-live");
  const brief = `Create FutureTech Innovation Summit 2027 on March 15, 2027, from 09:00 to 18:00, at Tel Aviv Convention Center, Israel. Use Asia/Jerusalem. Expect 150 attendees.

Main Hall has 200 seats, a built-in projector and sound system. Innovation Room has 100 seats, a built-in projector and Wi-Fi. Workshop Room has 60 seats, a whiteboard and Wi-Fi.
Daniel Cohen and Sarah Levi are AV technicians. Alex Morgan and Emily Davis are event coordinators. All four are available from 09:00 to 18:00.
Standalone equipment: 2 Portable Projector units, 2 Wireless Microphone units and 1 Portable Sound System. List them in inventory. None is required by an activity below.

Activities:
- Opening Keynote: 60 minutes, 150 attendees, built-in projector and sound system, one AV technician.
- AI Innovation Panel: 45 minutes, 90 attendees, built-in projector, one AV technician.
- Cloud Computing Workshop: 60 minutes, 50 attendees, Wi-Fi, one event coordinator.
- Startup Pitch Competition: 60 minutes, 90 attendees, built-in projector, one AV technician.
- Networking Lunch: 60 minutes, 150 attendees.
- Cybersecurity Workshop: 60 minutes, 50 attendees, Wi-Fi, one event coordinator.
- Closing Keynote: 30 minutes, 150 attendees, built-in projector and sound system, one AV technician.

Opening Keynote must finish before AI Innovation Panel, Cloud Computing Workshop, Startup Pitch Competition, Networking Lunch and Cybersecurity Workshop start. Each of those five activities must finish before Closing Keynote starts. No minimum gap beyond the finish-to-start order is required. Leave start times, rooms and individual assignments for the planner. Parallel sessions are allowed when they satisfy the rules and the available resources.`;
  await info.attach("submitted-f1-brief", { body: brief, contentType: "text/plain" });
  await page.goto("/events/new");
  await page.getByRole("button", { name: /Create with AI/ }).click();
  await page.getByLabel("Event brief").fill(brief);
  const response = page.waitForResponse(row => row.url().endsWith("/event-drafts/interpret") && row.request().method() === "POST", { timeout: 95000 });
  await page.getByRole("button", { name: "Generate event draft" }).click();
  const interpreted = await response;
  expect(interpreted.ok(), await interpreted.text()).toBe(true);
  const { draft } = await interpreted.json();
  expect(draft.unresolved_requirements).toEqual([]);
  expect(draft.activities).toHaveLength(7);
  expect(draft.resource_placeholders).toHaveLength(10);
  expect(draft.planning_rules.dependencies).toHaveLength(10);
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  await next.click();
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  await next.click();
  await next.click();
  await page.screenshot({ path: info.outputPath("f1-draft-review.png"), fullPage: true });
  await page.getByRole("button", { name: "Create draft", exact: true }).click();
  await expect(page).toHaveURL(/\/schedule$/);
  const root = new URL(page.url()).pathname.replace(/\/schedule$/, "");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible();
  const saved: EventSnapshot = await (await request.get(`/api/v1${root}/snapshot`, { headers })).json();
  expect(saved.event).toMatchObject({ name: "FutureTech Innovation Summit 2027", timezone: "Asia/Jerusalem", expected_attendance: 150 });
  expect(Date.parse(saved.event.starts_at)).toBe(Date.parse("2027-03-15T09:00:00+02:00"));
  expect(Date.parse(saved.event.ends_at)).toBe(Date.parse("2027-03-15T18:00:00+02:00"));
  expect(saved.activities).toHaveLength(7);
  expect(saved.resources).toHaveLength(10);
  const normalized = (values: readonly string[]) => values.map(value => value.toLowerCase().replace(/^built-in /, "")).sort();
  for (const [title, start, end, , attendance, features, person] of f1) {
    const activity = saved.activities.find(row => row.title === title)!;
    const minute = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    expect(activity).toMatchObject({ duration_minutes: minute(end) - minute(start), expected_attendance: attendance, starts_at: null, room_id: null });
    expect(normalized(activity.required_capabilities)).toEqual(normalized(features));
    expect((activity.resource_requirements ?? []).map(row => [row.kind, row.role.toLowerCase(), row.units])).toEqual(
      person ? [["STAFF", person === "EMILY" ? "event coordinator" : "av technician", 1]] : []);
  }
  for (const [name, capacity, features] of [["Main Hall", 200, ["projector", "sound system"]],
    ["Innovation Room", 100, ["projector", "Wi-Fi"]], ["Workshop Room", 60, ["whiteboard", "Wi-Fi"]]] as const) {
    const room = saved.resources.find(row => row.name === name)!;
    expect(room).toMatchObject({ kind: "ROOM", capacity });
    expect(normalized(room.capabilities)).toEqual(normalized(features));
  }
  for (const [name, role] of [["Daniel Cohen", "av technician"], ["Sarah Levi", "av technician"],
    ["Alex Morgan", "event coordinator"], ["Emily Davis", "event coordinator"]]) {
    const member = saved.resources.find(row => row.name === name)!;
    expect(member.kind).toBe("STAFF");
    expect(normalized(member.metadata_json.roles as string[])).toEqual([role]);
    expect(member.effective_capacity).toEqual([[saved.event.starts_at, saved.event.ends_at, 1]]);
  }
  for (const [name, quantity] of [["Portable Projector", 2], ["Wireless Microphone", 2], ["Portable Sound System", 1]] as const) {
    expect(saved.resources.find(row => row.name === name)).toMatchObject({ kind: "EQUIPMENT", quantity });
  }
  const titles = new Map(saved.activities.map(activity => [activity.id, activity.title]));
  const actual = saved.planning_rules!.dependencies.map(edge =>
    `${titles.get(edge.predecessor_id)} → ${titles.get(edge.successor_id)} · ${edge.minimum_gap_minutes}`).sort();
  expect(actual).toEqual(f1.slice(1, 6).flatMap(([title]) =>
    [`Opening Keynote → ${title} · 0`, `${title} → Closing Keynote · 0`]).sort());
  expect(saved.planning_rules?.exclusive_activity_ids).toEqual([]);
  expect(saved.planning_rules?.non_overlap).toEqual([]);
});

async function seed(request: APIRequestContext, headers: Record<string, string>, fixture: "F1" | "F1-B" | "F1-C" | "F2", panelGap = 0) {
  const isF2 = fixture === "F2", date = isF2 ? "2027-04-15" : "2027-03-15", offset = isF2 ? "+03:00" : "+02:00";
  const at = (clock: string) => `${date}T${clock}:00${offset}`;
  const room = (name: string, code: string, capacity: number, capabilities: string[] = []) => ({ name, code, capacity, capabilities, kind: "ROOM" });
  const stock = (name: string, code: string, quantity: number) => ({ name, code, quantity, capabilities: [name], kind: "EQUIPMENT" });
  const staff = (name: string, code: string, role: string) => ({ name, code, kind: "STAFF", metadata: { roles: [role] } });
  const resources = isF2 ? [room("Room A", "ROOM-A", 100), room("Room B", "ROOM-B", 100), stock("Portable Projector", "PROJ", 2)] : [
    room("Main Hall", "MAIN", 200, ["projector", "sound system"]), room("Innovation Room", "INNOV", 100, ["projector", "Wi-Fi"]),
    room("Workshop Room", "WORK", 60, ["whiteboard", "Wi-Fi"]), staff("Daniel Cohen", "DANIEL", "AV technician"),
    staff("Sarah Levi", "SARAH", "AV technician"), staff("Alex Morgan", "ALEX", "event coordinator"),
    staff("Emily Davis", "EMILY", "event coordinator"), stock("Portable Projector", "PROJ", 2),
    stock("Wireless Microphone", "MIC", 2), stock("Portable Sound System", "SOUND", 1),
  ];
  const activities = isF2 ? ["A", "B"].map((suffix, index) => ({
    draft_id: `draft-${index}`, code: `QA-${index}`, title: `Product Demonstration ${suffix}`, expected_attendance: 50, duration_minutes: 60,
    resource_requirements: [{ kind: "EQUIPMENT", capability: "Portable Projector", units: 1 }],
  })) : f1.map(([title, from, to, , attendance, features, person], index) => ({
    draft_id: `draft-${index}`, code: `QA-${index}`, title, expected_attendance: attendance,
    duration_minutes: (Date.parse(at(to)) - Date.parse(at(from))) / 60000,
    required_capabilities: [...features],
    resource_requirements: person ? [{ kind: "STAFF", role: person === "EMILY" ? "event coordinator" : "AV technician", units: 1 }] : [],
  }));
  const dependencies = !isF2 ? [1, 2, 3, 4, 5].flatMap(index => [
    { predecessor_id: "QA-0", successor_id: `QA-${index}`, minimum_gap_minutes: 0 },
    { predecessor_id: `QA-${index}`, successor_id: "QA-6", minimum_gap_minutes: index === 1 ? panelGap : 0 },
  ]) : [];
  const creation = await request.post("/api/v1/events", { headers, data: {
    name: isF2 ? "Equipment Quantity Test" : "FutureTech Innovation Summit 2027", timezone: "Asia/Jerusalem",
    starts_at: at("09:00"), ends_at: at(isF2 ? "17:00" : "18:00"), activities, resources,
    planning_rules: { dependencies, constraints: fixture === "F1-B" || fixture === "F1-C"
      ? [{ activity_id: "QA-0", earliest_start: at("09:30") }] : [] },
  } });
  expect(creation.status(), await creation.text()).toBe(201);
  const root = `/events/${(await creation.json()).id}`;
  const snapshot = async (): Promise<EventSnapshot> =>
    (await request.get(`/api/v1${root}/snapshot`, { headers })).json();
  const created = await snapshot();
  const ids = new Map(created.resources.map(row => [row.code, row.id]));
  for (const [index, activity] of activities.entries()) {
    const actual = created.activities.find(row => row.code === activity.code)!;
    let from = "11:00", to = "12:00", roomCode = index === 0 ? "ROOM-A" : "ROOM-B", person: string = "PROJ";
    if (!isF2) {
      [, from, to, roomCode, , , person] = f1[index];
      if (fixture === "F1-C") [from, to, roomCode] = f1c[index];
    }
    const offsetMillis = fixture === "F1-B" ? 30 * 60000 : 0;
    const response = await request.patch(`/api/v1${root}/activities/${actual.id}`, { headers: { ...headers, "If-Match": String(created.event.version + index) },
      data: { starts_at: new Date(Date.parse(at(from)) + offsetMillis).toISOString(), ends_at: new Date(Date.parse(at(to)) + offsetMillis).toISOString(),
        room_id: ids.get(roomCode), assignments: person ? [{ resource_id: ids.get(person), units: 1 }] : [] } });
    expect(response.status(), await response.text()).toBe(200);
  }
  const baseline = await snapshot();
  expect(baseline.validation.feasible).toBe(true);
  return { root, at, snapshot, baseline };
}

function activeState(snapshot: EventSnapshot) {
  return { version: snapshot.event.version, status: snapshot.event.status, rules: snapshot.planning_rules,
    resources: snapshot.resources, activities: snapshot.activities };
}

function verifyProposals(proposals: Proposal[], baseline: EventSnapshot, outage?: { name: string; start: number; end: number; units: number }) {
  const signatures = new Set<string>();
  let previousScore = -1;
  for (const proposal of proposals) {
    expect(proposal.score).toBeGreaterThanOrEqual(previousScore);
    previousScore = proposal.score;
    const plan = baseline.activities.map(activity => ({
      ...activity, ...proposal.changes.find(change => change.activity_id === activity.id),
    }));
    const shifts = plan.map(row => {
      const before = baseline.activities.find(activity => activity.id === row.id)!;
      return (Date.parse(row.starts_at!) - Date.parse(before.starts_at!)) / 60000;
    });
    const rounded = (value: number) => Number(value.toFixed(2));
    expect(proposal.impact).toMatchObject({
      total_delay_minutes: rounded(shifts.reduce((total, shift) => total + Math.max(shift, 0), 0)),
      total_advance_minutes: rounded(shifts.reduce((total, shift) => total + Math.max(-shift, 0), 0)),
      absolute_shift_minutes: rounded(shifts.reduce((total, shift) => total + Math.abs(shift), 0)),
    });
    const signature = JSON.stringify(plan.map(row => [row.id, Date.parse(row.starts_at!), row.room_id]));
    expect(signatures.has(signature)).toBe(false);
    signatures.add(signature);
    verifySchedule(plan as Activity[], baseline, outage);
  }
}

function verifySchedule(plan: Activity[], baseline: EventSnapshot, outage?: { name: string; start: number; end: number; units: number }) {
  const points: number[] = outage ? [outage.start, outage.end] : [];
  const time = (value: string | null) => Date.parse(value!);
  for (const activity of plan) {
    const original = baseline.activities.find(row => row.id === activity.id)!;
    expect(time(activity.ends_at) - time(activity.starts_at)).toBe(time(original.ends_at) - time(original.starts_at));
    expect(time(activity.starts_at)).toBeGreaterThanOrEqual(time(baseline.event.starts_at));
    expect(time(activity.ends_at)).toBeLessThanOrEqual(time(baseline.event.ends_at));
    const room = baseline.resources.find(row => row.id === activity.room_id)!;
    expect(room.capacity).toBeGreaterThanOrEqual(activity.expected_attendance);
    expect(room.capabilities).toEqual(expect.arrayContaining(activity.required_capabilities));
    const demands = activity.resource_requirements ?? [];
    expect(activity.assignments.reduce((sum, row) => sum + row.units, 0)).toBe(demands.reduce((sum, row) => sum + row.units, 0));
    for (const assignment of activity.assignments) {
      const resource = baseline.resources.find(row => row.id === assignment.resource_id)!;
      expect(demands.some(row => row.kind === resource.kind &&
        (!row.role || (resource.metadata_json.roles as string[]).includes(row.role)) &&
        (!row.capability || resource.capabilities.includes(row.capability)))).toBe(true);
    }
    points.push(time(activity.starts_at), time(activity.ends_at));
  }
  for (const point of [...new Set(points)]) {
    const active = plan.filter(row => time(row.starts_at) <= point && point < time(row.ends_at));
    const rooms = active.map(row => row.room_id);
    expect(new Set(rooms).size).toBe(rooms.length);
    for (const resource of baseline.resources) {
      const during = outage?.name === resource.name && outage.start <= point && point < outage.end;
      if (resource.kind === "ROOM" && during) expect(rooms).not.toContain(resource.id);
      if (resource.kind !== "ROOM") {
        const used = active.flatMap(row => row.assignments).filter(row => row.resource_id === resource.id).reduce((sum, row) => sum + row.units, 0);
        expect(used).toBeLessThanOrEqual(resource.quantity - (during ? outage.units : 0));
      }
    }
  }
  for (const rule of baseline.planning_rules?.dependencies ?? []) {
    const first = plan.find(row => row.id === rule.predecessor_id)!;
    const last = plan.find(row => row.id === rule.successor_id)!;
    expect(time(last.starts_at) - time(first.ends_at)).toBeGreaterThanOrEqual(rule.minimum_gap_minutes * 60000);
  }
}

async function report(page: Page, root: string, text: string) {
  await page.goto(`${root}/incidents/report`);
  await page.getByLabel("What happened?").fill(text);
  await page.getByRole("button", { name: "Save and review" }).click();
  await page.getByRole("button", { name: "Analyze report", exact: true }).click();
  await expect(page.getByLabel("Incident type")).toBeVisible({ timeout: live ? 65000 : 15000 });
}

async function generate(page: Page) {
  const confirmed = page.waitForResponse(response => response.url().endsWith("/confirm") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Confirm facts", exact: true }).click();
  expect((await confirmed).ok()).toBe(true);
  const ready = page.waitForResponse(response => response.url().endsWith("/generate") && response.request().method() === "POST", { timeout: live ? 100000 : 25000 });
  await page.getByRole("button", { name: "Find recovery plans" }).click();
  const response = await ready;
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as { proposals: Proposal[]; reason?: string; status: string };
}

async function schedulePreview(page: Page, root: string, instructions: string) {
  await page.goto(`${root}/schedule`);
  await page.getByRole("button", { name: "AI Planner", exact: true }).click();
  await page.getByLabel("Scheduling preferences").fill(instructions);
  const prepared = page.waitForResponse(response => response.url().endsWith("/schedule/plan") &&
    response.request().method() === "POST", { timeout: 25000 });
  await page.getByRole("button", { name: "Generate preview" }).click();
  const response = await prepared;
  expect(response.ok(), await response.text()).toBe(true);
  return response.json() as Promise<{ proposals: Proposal[]; status: string; reason?: string }>;
}

test("E2E-01 accepts the suggested time zone and saves the original availability", async ({ page, request }, info) => {
  test.skip(!enabled || info.project.name !== "chromium", "Round 3 suite runs opt-in on Chromium.");
  test.setTimeout(120000);
  const headers = await manager(page, request, "zone");
  await page.goto("/events/new");
  await page.getByRole("button", { name: /Create with AI/ }).click();
  await page.getByLabel("Event brief").fill(availabilityBrief);
  await page.getByRole("button", { name: "Generate event draft" }).click();
  await page.getByRole("button", { name: "Use suggested time zone Asia/Jerusalem" }).click({ timeout: 65000 });
  await expect(page.getByLabel("Time zone", { exact: true })).toHaveValue("Asia/Jerusalem");
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByLabel("Window start", { exact: true })).toHaveValue("2027-04-12 09:00");
  await expect(page.getByLabel("Window end", { exact: true })).toHaveValue("2027-04-12 13:00");
  await page.screenshot({ path: info.outputPath("normalized-availability.png"), fullPage: true });
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Create draft", exact: true }).click();
  await expect(page).toHaveURL(/\/schedule$/);
  const root = new URL(page.url()).pathname.replace(/\/schedule$/, "");
  const snapshot = await (await request.get(`/api/v1${root}/snapshot`, { headers })).json();
  expect(snapshot.activities[0].starts_at).toBeNull();
  expect(Date.parse(snapshot.resources[0].availability[0].start)).toBe(Date.parse("2027-04-12T09:00:00+03:00"));
  expect(Date.parse(snapshot.resources[0].availability[0].end)).toBe(Date.parse("2027-04-12T13:00:00+03:00"));
  if (live) return;
  for (const [clock, feasible] of [["09:00", true], ["10:00", true], ["12:00", true], ["12:30", false], ["14:00", false]] as const) {
    const result = await schedulePreview(page, root, `Schedule Opening Keynote on April 12, 2027, at ${clock} in Main Hall. This time and room are mandatory. Keep the original duration.`);
    if (feasible) {
      expect(result.proposals).toHaveLength(1);
      const change = result.proposals[0].changes[0];
      expect(Date.parse(change.starts_at!)).toBe(Date.parse(`2027-04-12T${clock}:00+03:00`));
      expect(change.room_id).toBe(snapshot.resources[0].id);
      await page.getByRole("button", { name: "Discard preview" }).click();
    } else {
      expect(result.status).toBe("INFEASIBLE");
      expect(result.reason).toContain("Main Hall");
      expect(result.reason).toContain("Effective availability");
    }
    const reloaded = await (await request.get(`/api/v1${root}/snapshot`, { headers })).json();
    expect(activeState(reloaded)).toEqual(activeState(snapshot));
  }
});

test("E2E-02 E2E-03 extract an unscheduled staff-backed activity and enforce staff shift boundaries", async ({ page, request }, info) => {
  test.skip(!enabled || info.project.name !== "chromium", "Round 3 suite runs opt-in on Chromium.");
  test.setTimeout(150000);
  const headers = await manager(page, request, "staff-draft");
  await page.goto("/events/new");
  await page.getByRole("button", { name: /Create with AI/ }).click();
  await page.getByLabel("Event brief").fill(staffBrief);
  await page.getByRole("button", { name: "Generate event draft" }).click();
  await expect(page.getByLabel("Time zone", { exact: true })).toHaveValue("Asia/Jerusalem", { timeout: 65000 });
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  await next.click();
  await page.getByRole("button", { name: "Confirm all on this step" }).click();
  await expect(page.getByLabel("Window end", { exact: true })).toHaveValue("2027-04-13 12:00");
  await next.click();
  await next.click();
  await page.getByRole("button", { name: "Create draft", exact: true }).click();
  await expect(page).toHaveURL(/\/schedule$/);
  const root = new URL(page.url()).pathname.replace(/\/schedule$/, "");
  const getSnapshot = async (): Promise<EventSnapshot> => (await (await request.get(`/api/v1${root}/snapshot`, { headers })).json());
  const baseline = await getSnapshot();
  expect(baseline.activities).toHaveLength(1);
  expect(baseline.activities[0]).toMatchObject({ title: "Technical Presentation", duration_minutes: 60,
    starts_at: null, room_id: null, required_capabilities: [], resource_requirements: [{ role: "AV technician", units: 1 }] });
  const staff = baseline.resources.find(row => row.kind === "STAFF")!;
  expect(staff.name).toBe("Daniel Cohen");
  expect(Date.parse(staff.availability[0].end)).toBe(Date.parse("2027-04-13T12:00:00+03:00"));
  if (live) return;
  for (const [clock, feasible] of [["10:00", true], ["11:00", true], ["11:30", false], ["14:00", false], ["10:00", true]] as const) {
    const result = await schedulePreview(page, root, `Schedule Technical Presentation on April 13, 2027, at ${clock} in Main Hall. This time and room are mandatory. Keep the original duration and resource requirements.`);
    if (feasible) {
      expect(result.proposals).toHaveLength(1);
      const change = result.proposals[0].changes[0];
      expect(Date.parse(change.starts_at!)).toBe(Date.parse(`2027-04-13T${clock}:00+03:00`));
      expect(change.assignments).toEqual([expect.objectContaining({ resource_id: staff.id, units: 1 })]);
      await page.getByRole("button", { name: "Discard preview" }).click();
    } else {
      expect(result.status).toBe("INFEASIBLE");
      expect(result.reason).toContain("Daniel Cohen");
      expect(result.reason).toContain("Effective availability");
    }
    expect(activeState(await getSnapshot())).toEqual(activeState(baseline));
  }
});

const cases = [
  { id: "001", key: "delay", fixture: "F1", activity: "Opening Keynote", delay: "30" },
  { id: "002", key: "room", fixture: "F1-B", resource: "Innovation Room", from: "10:30", to: "12:30", units: 1 },
  { id: "003", key: "staff", fixture: "F1-C", resource: "Sarah Levi", from: "09:00", to: "14:00", units: 1 },
  { id: "004-full", key: "full", fixture: "F2", resource: "Portable Projector", from: "10:30", to: "13:00", units: 2 },
  { id: "004-partial", key: "partial", fixture: "F2", resource: "Portable Projector", from: "10:30", to: "13:00", units: 1 },
  { id: "005", key: "missing", fixture: "F2", activity: "Product Demonstration A", delay: "45" },
  { id: "006-full", key: "impossible", fixture: "F2", resource: "Portable Projector", from: "09:00", to: "17:00", units: 2 },
  { id: "006-locks", key: "locked", fixture: "F2", resource: "Portable Projector", from: "10:30", to: "13:00", units: 2 },
  { id: "007", key: "combined", fixture: "F1-C", activity: "AI Innovation Panel", delay: "30" },
] as const;

for (const scenario of cases) test(`INC-E2E-${scenario.id} ${scenario.key}`, async ({ page, request }, info) => {
  test.skip(!enabled || info.project.name !== "chromium", "Round 3 suite runs opt-in on Chromium.");
  test.setTimeout(180000);
  const headers = await manager(page, request, scenario.key);
  const { root, baseline, snapshot, at } = await seed(request, headers, scenario.fixture);
  await report(page, root, reports[scenario.key]);
  const factsUrl = page.url();
  const incidentId = new URL(factsUrl).pathname.split("/").at(-1)!;
  const savedReport = await request.get(`/api/v1/incidents/${incidentId}`, { headers });
  expect(savedReport.ok()).toBe(true);
  expect((await savedReport.json()).raw_text).toBe(reports[scenario.key]);
  if (scenario.key === "missing") {
    await expect(page.getByRole("heading", { name: "Details to confirm" })).toBeVisible();
    await expect(page.getByText("Which activity is affected by the speaker delay?", { exact: true })).toBeVisible();
    await expect(page.getByText("How many minutes late will the speaker arrive?", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Confirm facts" }).click();
    const answer = "The speaker for Product Demonstration A will arrive 45 minutes late. The activity should retain its original duration of 60 minutes.";
    await page.getByLabel("Clarification answers").fill(answer);
    const clarificationResponse = (response: Awaited<ReturnType<Page["waitForResponse"]>>) =>
      new URL(response.url()).pathname.endsWith("/clarify") && response.request().method() === "POST";
    const attempt = page.waitForResponse(clarificationResponse, { timeout: live ? 65000 : 15000 });
    await page.getByRole("button", { name: "Analyze with updated details" }).click();
    if (!live) {
      expect((await attempt).ok()).toBe(false);
      await expect(page.getByLabel("Add or correct details")).toHaveValue(answer);
      const retry = page.waitForResponse(clarificationResponse, { timeout: 15000 });
      await page.getByRole("button", { name: "Analyze with updated details" }).click();
      expect((await retry).ok()).toBe(true);
      expect(await (await request.get(`/api/v1${root}/incidents`, { headers })).json()).toHaveLength(1);
    } else {
      const response = await attempt;
      expect(response.ok(), await response.text()).toBe(true);
    }
    await expect(page.getByRole("heading", { name: "Details to confirm" })).toHaveCount(0, { timeout: live ? 65000 : 15000 });
  }
  if ("activity" in scenario) {
    await expect(page.getByLabel("Affected activity").locator("option:checked")).toHaveText(scenario.activity);
    await expect(page.getByLabel("Delay in minutes")).toHaveValue(scenario.delay);
  }
  const outage = "resource" in scenario ? {
    name: scenario.resource, start: Date.parse(at(scenario.from)), end: Date.parse(at(scenario.to)), units: scenario.units,
  } : undefined;
  if (outage) {
    await expect(page.getByLabel("Unavailable resource").locator("option:checked")).toHaveText(outage.name);
    if (outage.name === "Portable Projector") await expect(page.getByLabel("Unavailable units")).toHaveValue(String(outage.units));
  }
  const checkboxes = page.getByRole("group", { name: "Keep activities fixed" }).getByRole("checkbox");
  await expect(page.getByRole("group", { name: "Keep activities fixed" }).locator("input:checked")).toHaveCount(
    scenario.key === "locked" ? 2 : scenario.key === "combined" ? 1 : 0);
  if (scenario.key === "combined") {
    await expect(page.getByLabel("Networking Lunch", { exact: true })).toBeChecked();
    await expect(page.getByLabel("Minimum gap in minutes")).toHaveValue("15");
  }
  if (liveAnalysisOnly) {
    await page.screenshot({ path: info.outputPath("reviewed-incident.png"), fullPage: true });
    expect(activeState(await snapshot())).toEqual(activeState(baseline));
    return;
  }
  let result = await generate(page);
  expect(activeState(await snapshot())).toEqual(activeState(baseline));
  if (scenario.key === "impossible") {
    expect(result.status).toBe("INFEASIBLE");
    expect(result.reason).toContain("zero available capacity throughout the event");
    expect(result.proposals).toHaveLength(0);
    return;
  }
  if (scenario.key === "locked") {
    expect(result.status).toBe("INFEASIBLE");
    await page.getByRole("button", { name: "Review facts again" }).click();
    for (const checkbox of await checkboxes.all()) await checkbox.uncheck();
    await expect(page.getByRole("heading", { name: "Reviewed scheduling requirements" })).toHaveCount(0);
    result = await generate(page);
  }
  expect(result.proposals.length).toBeGreaterThan(0);
  verifyProposals(result.proposals, baseline, outage);
  for (const proposal of result.proposals) {
    const candidates = baseline.activities.map(activity => ({ ...activity,
      ...proposal.changes.find(row => row.activity_id === activity.id) }));
    if ("activity" in scenario) {
      const original = baseline.activities.find(row => row.title === scenario.activity)!;
      const scheduled = candidates.find(row => row.id === original.id)!;
      expect(Date.parse(scheduled.starts_at!)).toBeGreaterThanOrEqual(Date.parse(original.starts_at!) + Number(scenario.delay) * 60000);
    }
    if (scenario.key === "combined") {
      const lunch = baseline.activities.find(row => row.title === "Networking Lunch")!;
      expect(candidates.find(row => row.id === lunch.id)).toMatchObject({ starts_at: lunch.starts_at, room_id: lunch.room_id });
      const panel = candidates.find(row => row.title === "AI Innovation Panel")!;
      const closing = candidates.find(row => row.title === "Closing Keynote")!;
      expect(Date.parse(closing.starts_at!) - Date.parse(panel.ends_at!)).toBeGreaterThanOrEqual(15 * 60000);
    }
  }
  await expect(page.getByRole("button", { name: "Review and approve" })).toBeVisible();
  const options = page.getByRole("group", { name: "Recovery options" }).getByRole("button");
  await expect(options).toHaveCount(result.proposals.length);
  for (const [index, option] of (await options.all()).entries()) {
    await option.click();
    const proposal = result.proposals[index];
    await expect(page.getByRole("heading", { name: proposal.title, exact: true })).toBeVisible();
    if (proposal.agent_metadata.tradeoffs?.length) {
      const tradeoffs = page.getByText("Trade-offs", { exact: true });
      await tradeoffs.click();
      for (const point of proposal.agent_metadata.tradeoffs) await expect(page.getByText(point, { exact: true })).toBeVisible();
    }
    await page.getByText("Impact and scheduling rules", { exact: true }).click();
    await expect(page.getByText("Total shift in minutes", { exact: true })).toBeVisible();
    const details = page.getByText("Change details", { exact: true });
    if (await details.count()) await details.click();
  }
  await options.first().click();
  const selected = result.proposals[0];
  await page.screenshot({ path: info.outputPath("verified-recovery.png"), fullPage: true });
  await page.getByRole("button", { name: "Review and approve" }).click();
  const approval = page.waitForResponse(response => response.url().endsWith("/approve") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Approve changes" }).click();
  const approvalResponse = await approval;
  expect(approvalResponse.ok()).toBe(true);
  expect(new URL(approvalResponse.url()).pathname).toBe(`/api/v1/proposals/${selected.id}/approve`);
  await page.goto(factsUrl);
  await expect(page.getByText(/^resolved$/i).first()).toBeVisible();
  const after = await snapshot();
  expect(after.event.version).toBe(baseline.event.version + 1);
  verifySchedule(after.activities, baseline, outage);
  const persisted = await snapshot();
  const booking = (activity: Pick<Activity, "starts_at" | "ends_at" | "room_id"> & {
    assignments: Array<Pick<Activity["assignments"][number], "resource_id" | "units" | "role" | "required_capability">>;
  }) => ({
    starts: Date.parse(activity.starts_at!), ends: Date.parse(activity.ends_at!), room: activity.room_id,
    assignments: activity.assignments.map(row => [row.resource_id, row.units, row.role, row.required_capability]).sort(),
  });
  for (const original of baseline.activities) {
    const change = selected.changes.find(row => row.activity_id === original.id);
    const saved = persisted.activities.find(row => row.id === original.id)!;
    expect(booking(saved)).toEqual(booking({ ...original, ...change }));
    expect(saved.resource_requirements).toEqual(original.resource_requirements);
  }
  if (outage) expect(after.resources.find(row => row.name === outage.name)?.outages).toHaveLength(1);
  await page.goto(`${root}/history`);
  await page.getByRole("button", { name: /Recovery plan approved/i }).first().click({ timeout: 10000 });
  const audit = page.getByRole("dialog", { name: "Audit details" });
  await expect(audit.getByText("Round 3 Reviewer", { exact: true })).toBeVisible();
  await expect(audit.getByRole("link", { name: "View incident" })).toBeVisible();
  if (outage && scenario.key === "partial") {
    const resource = after.resources.find(row => row.name === outage.name)!;
    await page.goto(`${root}/resources?resource=${resource.id}`);
    const drawer = page.getByRole("dialog", { name: outage.name });
    await expect(drawer.getByText("1 unit available", { exact: true })).toBeVisible();
    await drawer.getByRole("button", { name: "Restore availability" }).click();
    await expect(drawer.getByText("Resource restored", { exact: true }).last()).toBeVisible();
    const restored = await snapshot();
    const inventory = restored.resources.find(row => row.id === resource.id)!;
    expect(inventory.quantity).toBe(2);
    expect(inventory.effective_capacity?.map(window => window[2])).toEqual([2]);
    expect(inventory.outages[0].restored_at).toBeTruthy();
    await page.goto(`${root}/history`);
    await page.getByRole("button", { name: /Resource availability restored/i }).first().click({ timeout: 10000 });
    await expect(audit.getByRole("link", { name: "View incident" })).toBeVisible();
  }
});

for (const kind of ["equipment", "room", "staff"] as const) test(`SIM-E2E-01 runs a hypothetical ${kind} outage without modifying active event data`, async ({ page, request }, info) => {
  test.skip(!enabled || live || info.project.name !== "chromium", "Run the shared simulation check in the controlled suite.");
  test.setTimeout(65000);
  const headers = await manager(page, request, `simulation-${kind}`);
  const { root, baseline, snapshot, at } = await seed(request, headers, kind === "equipment" ? "F2" : "F1-C");
  const [name, date, start, end] = kind === "equipment" ? ["Portable Projector", "2027-04-15", "10:30", "13:00"]
    : kind === "room" ? ["Innovation Room", "2027-03-15", "11:30", "12:30"]
    : ["Sarah Levi", "2027-03-15", "09:00", "14:00"];
  await page.goto(`${root}/simulations`);
  await page.getByRole("button", { name: "Manual room closure" }).click();
  await page.getByLabel("Resource", { exact: true }).selectOption({ label: name });
  if (kind === "equipment") await page.getByLabel("Unavailable units", { exact: true }).fill("1");
  await page.getByLabel("From", { exact: true }).fill(`${date} ${start}`);
  await page.getByLabel("Until", { exact: true }).fill(`${date} ${end}`);
  const simulation = page.waitForResponse(response => response.url().endsWith("/simulate") && response.request().method() === "POST", { timeout: 25000 });
  await page.getByRole("button", { name: "Run simulation" }).click();
  const response = await simulation;
  expect(response.ok(), await response.text()).toBe(true);
  const result = await response.json();
  const resource = baseline.resources.find(row => row.name === name)!;
  expect(result.validation.violations).toContainEqual(expect.objectContaining(kind === "equipment" ? {
    code: "EQUIPMENT_CAPACITY", details: expect.objectContaining({ required_units: 2, available_units: 1 }),
  } : { code: "RESOURCE_OUTAGE", resource_ids: [resource.id] }));
  expect(result.alternatives.length).toBeGreaterThan(0);
  const outage = { name, start: Date.parse(at(start)), end: Date.parse(at(end)), units: 1 };
  for (const alternative of result.alternatives) {
    const plan = baseline.activities.map(row => {
      const diff = alternative.find((change: {activity_id: string}) => change.activity_id === row.id);
      return { ...row, ...Object.fromEntries(Object.entries(diff?.fields ?? {})
        .map(([key, value]) => [key, (value as { after: unknown }).after])) };
    });
    verifySchedule(plan, baseline, outage);
  }
  await expect(page.getByRole("heading", { name: "Simulation result" })).toBeVisible();
  await page.reload();
  expect(activeState(await snapshot())).toEqual(activeState(baseline));
});

test("E2E-03 equipment inventory edits revalidate both concurrent activities", async ({ page, request }, info) => {
  test.skip(!enabled || live || info.project.name !== "chromium", "Run inventory edits in the controlled suite.");
  test.setTimeout(65000);
  const headers = await manager(page, request, "inventory");
  const { root, baseline, snapshot } = await seed(request, headers, "F2");
  const resource = baseline.resources.find(row => row.kind === "EQUIPMENT")!;
  const affected = baseline.activities.map(row => row.id).sort();

  for (const quantity of [1, 2]) {
    await page.goto(`${root}/resources?resource=${resource.id}`);
    const drawer = page.getByRole("dialog", { name: resource.name });
    await drawer.getByRole("button", { name: "Edit resource" }).click();
    await drawer.getByLabel("Quantity", { exact: true }).fill(String(quantity));
    await drawer.getByRole("button", { name: "Save resource" }).click();
    await expect(drawer.getByText(quantity === 1 ? "1 unit" : "2 units", { exact: true })).toBeVisible();
    await drawer.getByRole("button", { name: "Close" }).click();
    await page.getByRole("link", { name: "Schedule", exact: true }).click();
    await page.getByRole("button", { name: "Validate schedule" }).click();
    await expect(page.getByRole("heading", { name: "Schedule checks" })).toBeVisible();
    const current = await snapshot();
    expect(current.activities).toEqual(baseline.activities);
    expect(current.validation.feasible).toBe(quantity === 2);
    if (quantity === 1) {
      const violation = current.validation.violations.find(row => row.code === "EQUIPMENT_CAPACITY");
      expect(violation?.activity_ids.sort()).toEqual(affected);
      expect(violation?.details).toMatchObject({ required_units: 2, available_units: 1 });
      await page.screenshot({ path: info.outputPath("quantity-validation.png"), fullPage: true });
    }
  }
});

const canRunCompletion = (project: string) => enabled && !live && project === "chromium";

async function changeActivity(page: Page, root: string, id: string, date: string, start: string, end: string,
  edits?: { room?: string; replaceStaff?: { from: string; to: string } }) {
  await page.goto(`${root}/schedule?activity=${id}`);
  const editor = page.getByRole("dialog", { name: "Activity details" });
  await editor.getByLabel("Start time", { exact: true }).fill(`${date} ${start}`);
  await editor.getByLabel("End time", { exact: true }).fill(`${date} ${end}`);
  if (edits?.room) await editor.getByRole("combobox", { name: "Room", exact: true }).selectOption({ label: edits.room });
  if (edits?.replaceStaff) {
    await editor.getByText("Assigned staff and equipment", { exact: false }).click();
    await editor.getByRole("checkbox", { name: edits.replaceStaff.from, exact: true }).uncheck();
    await editor.getByRole("checkbox", { name: edits.replaceStaff.to, exact: true }).check();
  }
  const update = page.waitForResponse(row => row.url().endsWith(`/activities/${id}`) && row.request().method() === "PATCH");
  await editor.getByRole("button", { name: "Save activity" }).click();
  const response = await update;
  expect(response.ok(), await response.text()).toBe(true);
}

const windowCases = [
  { key: "room", kind: "ROOM", date: "2027-04-12", title: "Room Window Session", windows: [["09:00", "13:00"]],
    good: ["09:00", "10:00", "12:00"], bad: ["12:30", "14:00"], initial: "10:00", code: "ROOM_UNAVAILABLE" },
  { key: "staff", kind: "STAFF", date: "2027-04-13", title: "Staff Window Session", windows: [["09:00", "12:00"]],
    good: ["10:00", "11:00"], bad: ["11:30", "14:00"], initial: "10:00", code: "RESOURCE_UNAVAILABLE" },
  { key: "equipment", kind: "EQUIPMENT", date: "2027-04-14", title: "Product Demonstration", windows: [["10:00", "13:00"]],
    good: ["10:00", "11:00", "12:00"], bad: ["09:30", "12:30", "14:00"], initial: "11:00", code: "EQUIPMENT_CAPACITY" },
  ...(["ROOM", "STAFF", "EQUIPMENT"] as const).map(kind => ({ key: `split-${kind.toLowerCase()}`, kind, date: "2027-04-16",
    title: "Technical Workshop", windows: [["09:00", "11:00"], ["13:00", "17:00"]],
    good: ["09:00", "10:00", "13:00", "14:00"], bad: ["10:30", "11:30", "12:30"], initial: "10:00",
    code: kind === "ROOM" ? "ROOM_UNAVAILABLE" : kind === "STAFF" ? "RESOURCE_UNAVAILABLE" : "EQUIPMENT_CAPACITY" })),
] as const;

const plusHour = (clock: string) => `${String(Number(clock.slice(0, 2)) + 1).padStart(2, "0")}:${clock.slice(3)}`;

for (const scenario of windowCases) test(`QA3-WINDOW ${scenario.key} planner, manual edit and validation`, async ({ page, request }, info) => {
  test.skip(!canRunCompletion(info.project.name), "Requires the controlled Chromium run.");
  test.setTimeout(100000);
  const headers = await manager(page, request, scenario.key);
  const at = (clock: string) => `${scenario.date}T${clock}:00+03:00`;
  const windows = scenario.windows.map(([start, end]) => ({ start: at(start), end: at(end) }));
  const hall = { code: "MAIN", name: "Main Hall", kind: "ROOM", capacity: 100, availability: scenario.kind === "ROOM" ? windows : [] };
  const resource = scenario.kind === "STAFF"
    ? { code: "TECH", name: "Daniel Cohen", kind: "STAFF", metadata: { roles: ["AV technician"] }, availability: windows }
    : { code: "PROJ", name: "Portable Projector", kind: "EQUIPMENT", quantity: 1, capabilities: ["Portable Projector"], availability: windows };
  const created = await request.post("/api/v1/events", { headers, data: {
    name: scenario.key.startsWith("split") ? "Multiple Availability Windows Test" : `${scenario.kind} Availability Test`,
    timezone: "Asia/Jerusalem", starts_at: at("09:00"), ends_at: at("17:00"), expected_attendance: 80,
    resources: scenario.kind === "ROOM" ? [hall] : [hall, resource],
  } });
  expect(created.status(), await created.text()).toBe(201);
  const root = `/events/${(await created.json()).id}`;
  const snapshot = async (): Promise<EventSnapshot> => (await (await request.get(`/api/v1${root}/snapshot`, { headers })).json());
  const empty = await snapshot();
  const room = empty.resources.find(row => row.code === "MAIN")!;
  const limited = empty.resources.find(row => row.kind === scenario.kind)!;
  const requirements = scenario.kind === "ROOM" ? [] : scenario.kind === "STAFF"
    ? [{ kind: "STAFF", role: "AV technician", units: 1 }]
    : [{ kind: "EQUIPMENT", capability: "Portable Projector", units: 1 }];
  const activityResponse = await request.post(`/api/v1${root}/activities`, { headers: { ...headers, "If-Match": String(empty.event.version) }, data: {
    title: scenario.title, code: "WINDOW", room_id: room.id, expected_attendance: 80,
    starts_at: at(scenario.initial), ends_at: at(plusHour(scenario.initial)), resource_requirements: requirements,
    assignments: requirements.length ? [{ resource_id: limited.id, units: 1 }] : [],
  } });
  expect(activityResponse.status(), await activityResponse.text()).toBe(201);
  const baseline = await snapshot();
  const activity = baseline.activities[0];
  expect(baseline.validation.feasible).toBe(true);
  await page.goto(`${root}/resources?resource=${limited.id}`);
  await page.reload();
  const drawer = page.getByRole("dialog", { name: limited.name });
  for (const [from, to] of scenario.windows) await expect(drawer.getByText(new RegExp(`${from} to .*${to}`)).first()).toBeVisible();

  const slots = [...scenario.good.map(clock => [clock, true] as const), ...scenario.bad.map(clock => [clock, false] as const)];
  for (const [clock, allowed] of slots) {
    const result = await schedulePreview(page, root, `Schedule ${scenario.title} from ${clock} to ${plusHour(clock)} in Main Hall. The time and room are mandatory. Preserve the original duration and resource requirements.`);
    if (allowed) {
      expect(result.proposals).toHaveLength(1);
      const change = result.proposals[0].changes[0];
      expect(Date.parse(change?.starts_at ?? activity.starts_at!)).toBe(Date.parse(at(clock)));
      expect(change?.room_id ?? activity.room_id).toBe(room.id);
      expect((change?.assignments ?? activity.assignments).map(row => row.resource_id)).toEqual(requirements.length ? [limited.id] : []);
      await page.getByRole("button", { name: "Discard preview" }).click();
    } else {
      expect(result.status).toBe("INFEASIBLE");
      expect(result.proposals).toEqual([]);
      expect(result.reason).toContain(limited.name);
      expect(result.reason).toContain("Effective availability");
    }
    expect(activeState(await snapshot())).toEqual(activeState(baseline));
  }
  const outside = scenario.bad[0];
  await changeActivity(page, root, activity.id, scenario.date, outside, plusHour(outside));
  await page.getByRole("button", { name: "Validate schedule" }).click();
  await expect(page.getByRole("heading", { name: "Schedule checks" })).toBeVisible();
  const invalid = await snapshot();
  expect(invalid.validation.feasible).toBe(false);
  expect(invalid.validation.violations).toContainEqual(expect.objectContaining({
    code: scenario.code, activity_ids: [activity.id], resource_ids: [limited.id],
  }));
  await page.screenshot({ path: info.outputPath("manual-invalid-window.png"), fullPage: true });
  await changeActivity(page, root, activity.id, scenario.date, scenario.initial, plusHour(scenario.initial));
  await page.getByRole("button", { name: "Validate schedule" }).click();
  await expect(page.getByText("Schedule validated", { exact: true })).toBeVisible();
  expect((await snapshot()).validation.feasible).toBe(true);
  if (scenario.key === "room") {
    const planned = await schedulePreview(page, root, "Schedule Room Window Session from 10:00 to 11:00 in Main Hall. The time and room are mandatory.");
    expect(planned.proposals).toHaveLength(1);
    await page.getByRole("button", { name: "Apply schedule" }).click();
    await expect(page.getByText(/Schedule updated to version/)).toBeVisible();
    await page.reload();
    await page.getByText("Saved scheduling requirements", { exact: true }).click();
    const rules = (await snapshot()).planning_rules?.constraints ?? [];
    expect(rules.filter(rule => rule.activity_id === activity.id && rule.fixed_start)).toHaveLength(1);
    expect(Date.parse(rules.find(rule => rule.fixed_start)!.fixed_start!)).toBe(Date.parse(at("10:00")));
  }
});

async function getOutagePlan(page: Page, root: string, text: string) {
  await report(page, root, text);
  const incidentPath = new URL(page.url()).pathname;
  const result = await generate(page);
  expect(result.proposals.length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Review and approve" }).click();
  const applied = page.waitForResponse(row => row.url().endsWith("/approve") && row.request().method() === "POST");
  await page.getByRole("button", { name: "Approve changes" }).click();
  const response = await applied;
  expect(response.ok(), await response.text()).toBe(true);
  return incidentPath.split("/").at(-1)!;
}

test("QA3-GAP verifies 10, 15 and 20 minutes against a persisted 15-minute rule", async ({ page, request }, info) => {
  test.skip(!canRunCompletion(info.project.name), "Requires the controlled Chromium run.");
  test.setTimeout(90000);
  const headers = await manager(page, request, "gap");
  const { root, baseline, snapshot, at } = await seed(request, headers, "F1-C", 15);
  const panel = baseline.activities.find(row => row.title === "AI Innovation Panel")!;
  const closing = baseline.activities.find(row => row.title === "Closing Keynote")!;
  await page.goto(`${root}/schedule`);
  await page.getByText("Saved scheduling requirements", { exact: true }).click();
  await expect(page.getByText(/AI Innovation Panel must finish before Closing Keynote starts, with at least 15 minutes/)).toBeVisible();
  await page.reload();
  expect((await snapshot()).planning_rules).toEqual(baseline.planning_rules);
  for (const [from, to, gap] of [["14:55", "15:25", 10], ["15:00", "15:30", 15], ["15:05", "15:35", 20]] as const) {
    const result = await schedulePreview(page, root, `Schedule AI Innovation Panel on March 15, 2027, from 14:00 to 14:45 in Innovation Room. Schedule Closing Keynote on March 15, 2027, from ${from} to ${to} in Main Hall. Both requested time slots and room assignments are mandatory. Keep all other activities in their current time slots and rooms. Preserve all existing saved scheduling requirements, activity durations, resource requirements, and dependencies.`);
    if (gap === 10) {
      expect(result.status).toBe("INFEASIBLE");
      expect(result.reason).toMatch(/gap is 10 minutes.*minimum is 15 minutes.*15:00/);
      expect(result.proposals).toEqual([]);
    } else {
      const [proposal] = result.proposals;
      const proposedPanel = proposal.changes.find(row => row.activity_id === panel.id)!;
      const proposedClosing = proposal.changes.find(row => row.activity_id === closing.id)!;
      expect(Date.parse(proposedPanel.starts_at!)).toBe(Date.parse(at("14:00")));
      expect(Date.parse(proposedClosing.starts_at!) - Date.parse(proposedPanel.ends_at!)).toBe(gap * 60000);
      await page.getByRole("button", { name: "Discard preview" }).click();
      const invalidApproval = await request.post(`/api/v1/schedule-proposals/${proposal.id}/approve`, {
        headers, data: { base_version: baseline.event.version },
      });
      expect(invalidApproval.status()).toBe(422);
    }
    expect(activeState(await snapshot())).toEqual(activeState(baseline));
  }
  await changeActivity(page, root, panel.id, "2027-03-15", "14:00", "14:45");
  await changeActivity(page, root, closing.id, "2027-03-15", "14:55", "15:25");
  expect((await snapshot()).validation.feasible).toBe(false);
  await changeActivity(page, root, closing.id, "2027-03-15", "15:00", "15:30");
  expect((await snapshot()).validation.feasible).toBe(true);
});

test("QA3-F2 plans parallel and staggered assignments with both inventory levels", async ({ page, request }, info) => {
  test.skip(!canRunCompletion(info.project.name), "Requires the controlled Chromium run.");
  test.setTimeout(90000);
  const headers = await manager(page, request, "parallel");
  const { root, snapshot, at } = await seed(request, headers, "F2");
  const original = await snapshot();
  const projector = original.resources.find(row => row.kind === "EQUIPMENT")!;
  const b = original.activities.find(row => row.code === "QA-1")!;
  for (const [quantity, from, to, allowed] of [[1, "11:00", "12:00", false],
    [1, "11:30", "12:30", false], [1, "12:00", "13:00", true], [2, "11:00", "12:00", true]] as const) {
    const current = await snapshot();
    const stock = current.resources.find(row => row.id === projector.id)!;
    if (stock.quantity !== quantity) {
      const updated = await request.patch(`/api/v1${root}/resources/${stock.id}`, {
        headers: { ...headers, "If-Match": String(current.event.version) },
        data: { code: stock.code, kind: stock.kind, name: stock.name, quantity, capabilities: stock.capabilities },
      });
      expect(updated.ok(), await updated.text()).toBe(true);
    }
    const baseline = await snapshot();
    const result = await schedulePreview(page, root, `Schedule Product Demonstration A from 11:00 to 12:00 in Room A. Schedule Product Demonstration B from ${from} to ${to} in Room B. Both times and rooms are mandatory.`);
    if (allowed) {
      const [proposal] = result.proposals;
      expect(proposal).toBeDefined();
      expect(Date.parse(proposal.changes.find(row => row.activity_id === b.id)?.starts_at ?? b.starts_at!)).toBe(Date.parse(at(from)));
      if (quantity === 2) {
        await page.getByRole("button", { name: "Apply schedule" }).click();
        await expect(page.getByText(/Schedule updated to version/)).toBeVisible();
        expect((await snapshot()).event.version).toBe(baseline.event.version + 1);
        continue;
      }
      await page.getByRole("button", { name: "Discard preview" }).click();
      const flexiblePlan = await schedulePreview(page, root, "Choose feasible times and rooms automatically and preserve both durations and projector requirements.");
      const [flexibleProposal] = flexiblePlan.proposals;
      const starts = baseline.activities.map(row => {
        const change = flexibleProposal.changes.find(item => item.activity_id === row.id);
        return Date.parse(change?.starts_at ?? row.starts_at!);
      }).sort();
      expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(60 * 60000);
      await page.getByRole("button", { name: "Discard preview" }).click();
    } else {
      expect(result.status).toBe("INFEASIBLE");
      expect(result.reason).toContain("only 1 is available");
    }
    expect(activeState(await snapshot())).toEqual(activeState(baseline));
  }
});

test("QA3-OUTAGE numbered duplicate and additional equipment failures restore independently", async ({ page, request }, info) => {
  test.skip(!canRunCompletion(info.project.name), "Requires the controlled Chromium run.");
  test.setTimeout(100000);
  const headers = await manager(page, request, "numbered-outage");
  const { root, snapshot } = await seed(request, headers, "F2");
  const projector = (await snapshot()).resources.find(row => row.kind === "EQUIPMENT")!;
  const ambiguous = "Portable Projector is unavailable on April 15, 2027, from 10:30 to 13:00.";
  await report(page, root, ambiguous);
  await expect(page.getByText(/How many units of Portable Projector are unavailable/)).toBeVisible();
  await expect(page.getByLabel("Unavailable units", { exact: false })).toHaveValue("");
  const first = await getOutagePlan(page, root, "Portable Projector unit #1 failed from 10:30 to 13:00.");
  await getOutagePlan(page, root, "Portable Projector unit #1 failed from 11:00 to 12:00.");
  let state = (await snapshot()).resources.find(row => row.id === projector.id)!;
  expect(state.effective_capacity?.map(segment => segment[2])).toEqual([2, 1, 2]);
  await getOutagePlan(page, root, "Portable Projector unit #2 failed from 11:00 to 12:00.");
  state = (await snapshot()).resources.find(row => row.id === projector.id)!;
  expect(state.effective_capacity?.map(segment => segment[2])).toEqual([2, 1, 0, 1, 2]);
  await page.goto(`${root}/resources?resource=${projector.id}`);
  const drawer = page.getByRole("dialog", { name: projector.name });
  const firstReport = drawer.locator("article").filter({ has: page.getByRole("link", { name: "View incident" }).and(page.locator(`[href$="/${first}"]`)) });
  await firstReport.getByRole("button", { name: "Restore availability" }).click();
  await expect(firstReport.getByText("Resource restored", { exact: true })).toBeVisible();
  await page.reload();
  state = (await snapshot()).resources.find(row => row.id === projector.id)!;
  expect(state.effective_capacity?.map(segment => segment[2])).toEqual([2, 0, 2]);
  expect(state.outages).toHaveLength(3);
  expect(state.outages.filter(row => row.restored_at).map(row => row.incident_id)).toEqual([first]);
  await page.screenshot({ path: info.outputPath("overlapping-outages-restoration.png"), fullPage: true });
});

test("QA3-ZONE free-text confirmation normalizes availability and persists the draft", async ({ page, request }, info) => {
  test.skip(!canRunCompletion(info.project.name), "Requires the controlled Chromium run.");
  const headers = await manager(page, request, "zone-text");
  await page.goto("/events/new");
  await page.getByRole("button", { name: /Create with AI/ }).click();
  await page.getByLabel("Event brief").fill(availabilityBrief);
  await page.getByRole("button", { name: "Generate event draft" }).click();
  await page.getByLabel("Clarification answers").fill("Use the Asia/Jerusalem time zone.");
  await page.getByRole("button", { name: "Update AI draft" }).click();
  await expect(page.getByLabel("Time zone", { exact: true })).toHaveValue("Asia/Jerusalem");
  expect(new URL(page.url()).searchParams.get("draft")).toBeTruthy();
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByLabel("Window start", { exact: true })).toHaveValue("2027-04-12 09:00");
  await expect(page.getByLabel("Window end", { exact: true })).toHaveValue("2027-04-12 13:00");
  const draft = new URL(page.url()).searchParams.get("draft")!;
  const response = await request.get(`/api/v1/event-drafts/${draft}`, { headers });
  expect(response.ok()).toBe(true);
  const { draft: saved } = await response.json();
  expect(saved.activities).toHaveLength(1);
  expect(saved.planning_rules.constraints).toEqual([]);
  expect(Date.parse(saved.resource_placeholders[0].availability[0].start)).toBe(Date.parse("2027-04-12T09:00:00+03:00"));
});

for (const kind of ["room", "staff", "full", "partial"] as const) test(`QA3-APPROVED ${kind} outage revalidates edits and links restoration`, async ({ page, request }, info) => {
  test.skip(!canRunCompletion(info.project.name), "Requires the controlled Chromium run.");
  test.setTimeout(125000);
  const headers = await manager(page, request, `approved-${kind}`);
  const isEquipment = kind === "full" || kind === "partial";
  const { root, baseline, snapshot, at } = await seed(request, headers, kind === "room" ? "F1-B" : kind === "staff" ? "F1-C" : "F2");
  const incidentId = await getOutagePlan(page, root, reports[kind]);
  const approved = await snapshot();
  const name = kind === "room" ? "Innovation Room" : kind === "staff" ? "Sarah Levi" : "Portable Projector";
  const resource = approved.resources.find(row => row.name === name)!;
  const activity = approved.activities.find(row => row.title === (kind === "room" ? "Cybersecurity Workshop" : kind === "staff" ? "Opening Keynote" : "Product Demonstration A"))!;
  await page.goto(`${root}/schedule`);
  await expect(page.getByRole("heading", { name: "Approved outages" })).toBeVisible();
  if (kind === "room") await expect(page.getByTitle("Innovation Room unavailable 10:30–12:30")).toBeVisible();
  if (kind === "staff") {
    expect(approved.activities.map(row => [row.id, row.starts_at, row.ends_at, row.room_id])).toEqual(baseline.activities.map(row => [row.id, row.starts_at, row.ends_at, row.room_id]));
    const cover = approved.resources.find(row => row.name === "Daniel Cohen")!;
    expect(activity.assignments.map(row => row.resource_id)).toEqual([cover.id]);
    await changeActivity(page, root, activity.id, "2027-03-15", "09:30", "10:30", { replaceStaff: { from: "Daniel Cohen", to: name } });
  } else if (kind === "room") {
    const blocked = await schedulePreview(page, root, "Schedule Cybersecurity Workshop on March 15, 2027, from 11:30 to 12:30 in Innovation Room. The requested time and room are mandatory. Preserve all saved constraints and activity requirements.");
    expect(blocked.status).toBe("INFEASIBLE");
    expect(blocked.reason).toMatch(/Innovation Room.*Outages:.*10:30–12:30/);
    const legal = await schedulePreview(page, root, "Schedule Cybersecurity Workshop from 12:30 to 13:30 in Innovation Room. This time and room are mandatory. Other activities can move.");
    expect(legal.proposals).toHaveLength(1);
    await page.getByRole("button", { name: "Discard preview" }).click();
    expect(activeState(await snapshot())).toEqual(activeState(approved));
    await changeActivity(page, root, activity.id, "2027-03-15", "11:30", "12:30", { room: name });
  } else {
    const equipmentCases = kind === "full" ? [["11:00", "13:00", false]] as const : [
      ["11:00", "12:00", true], ["11:00", "11:00", false], ["09:30", "09:30", true],
      ["13:00", "13:00", true], ["10:00", "10:00", false], ["10:00", "12:00", true],
    ] as const;
    for (const [first, second, allowed] of equipmentCases) {
      const result = await schedulePreview(page, root, `Schedule Product Demonstration A from ${first} to ${plusHour(first)} in Room A. Schedule Product Demonstration B from ${second} to ${plusHour(second)} in Room B. Both times and rooms are mandatory.`);
      if (allowed) {
        const [proposal] = result.proposals;
        const plan = approved.activities.map(row => ({ ...row, ...proposal.changes.find(change => change.activity_id === row.id) }));
        verifySchedule(plan as Activity[], baseline, { name, start: Date.parse(at("10:30")), end: Date.parse(at("13:00")), units: 1 });
        await page.getByRole("button", { name: "Discard preview" }).click();
      } else {
        expect(result.status).toBe("INFEASIBLE");
        if (kind === "full") expect(result.reason).toMatch(/Effective availability:.*09:00–10:30.*13:00–17:00/);
        else expect(result.reason).toContain("only 1 is available");
      }
      expect(activeState(await snapshot())).toEqual(activeState(approved));
    }
    await changeActivity(page, root, activity.id, "2027-04-15", "11:00", "12:00");
    if (kind === "partial") {
      const other = approved.activities.find(row => row.id !== activity.id)!;
      await changeActivity(page, root, other.id, "2027-04-15", "11:00", "12:00");
    }
  }
  await page.getByRole("button", { name: "Validate schedule" }).click();
  await expect(page.getByRole("heading", { name: "Schedule checks" })).toBeVisible();
  const edited = await snapshot();
  expect(edited.validation.feasible).toBe(false);
  expect(edited.validation.violations).toContainEqual(expect.objectContaining({
    code: kind === "partial" ? "EQUIPMENT_CAPACITY" : "RESOURCE_OUTAGE", resource_ids: [resource.id],
  }));
  await page.goto(`${root}/resources?resource=${resource.id}`);
  const drawer = page.getByRole("dialog", { name });
  await drawer.getByRole("button", { name: "Restore availability" }).click();
  await expect(drawer.getByText("Resource restored", { exact: true }).last()).toBeVisible();
  const restored = await snapshot();
  expect(restored.resources.find(row => row.id === resource.id)?.outages[0]).toMatchObject({ incident_id: incidentId, restored_at: expect.any(String) });
  expect(restored.resources.find(row => row.id === resource.id)?.availability).toEqual(resource.availability);
  expect(restored.validation.violations.filter(row => row.resource_ids.includes(resource.id) && ["RESOURCE_OUTAGE", "EQUIPMENT_CAPACITY"].includes(row.code))).toEqual([]);
  if (isEquipment || kind === "staff") expect(restored.validation.feasible).toBe(true);
  await page.goto(`${root}/history?incident=${incidentId}`);
  await expect(page.getByRole("combobox", { name: "Incident", exact: true })).toHaveValue(incidentId);
  await page.getByRole("combobox", { name: "Origin", exact: true }).selectOption({ label: "Manual edit" });
  const history = await (await request.get(`/api/v1${root}/history`, { headers })).json();
  const recorded = history.find((row: { action: string }) => row.action === "RESOURCE_RESTORED");
  const dateFields = new Intl.DateTimeFormat("en", { timeZone: baseline.event.timezone, year: "numeric",
    month: "2-digit", day: "2-digit" }).formatToParts(new Date(recorded.created_at));
  const date = ["year", "month", "day"].map(part => dateFields.find(row => row.type === part)!.value).join("-");
  await page.getByRole("textbox", { name: "Date", exact: true }).fill(date);
  await expect(page.getByRole("button", { name: /Recovery plan approved/i })).toHaveCount(0);
  await page.getByRole("button", { name: /Resource availability restored/i }).click();
  const audit = page.getByRole("dialog", { name: "Audit details" });
  await expect(audit.getByRole("link", { name: "View incident" })).toHaveAttribute("href", `${root}/incidents/${incidentId}`);
  await expect(audit.getByText("Event-local time", { exact: true })).toBeVisible();
  await expect(audit.getByText("Event version", { exact: true })).toBeVisible();
});

test("LIVE-HEBREW resolves two missing speaker facts without creating another report", async ({ page, request }, info) => {
  test.skip(!enabled || !live || info.project.name !== "chromium", "Requires the live Gemini provider.");
  test.setTimeout(140000);
  const headers = await manager(page, request, "hebrew-report");
  const { root, baseline, snapshot } = await seed(request, headers, "F2");
  await report(page, root, "אחד המרצים יגיע באיחור.");
  await expect(page.getByText("Which activity is affected by the speaker delay?", { exact: true })).toBeVisible();
  await expect(page.getByText("How many minutes late will the speaker arrive?", { exact: true })).toBeVisible();
  const clarification = page.waitForResponse(row => row.url().endsWith("/clarify") && row.request().method() === "POST", { timeout: 65000 });
  await page.getByLabel("Clarification answers").fill("המרצה של Product Demonstration A יגיע באיחור של 45 דקות. יש לשמור על משך הפעילות המקורי של 60 דקות.");
  await page.getByRole("button", { name: "Analyze with updated details" }).click();
  const response = await clarification;
  expect(response.ok(), await response.text()).toBe(true);
  await expect(page.getByLabel("Affected activity").locator("option:checked")).toHaveText("Product Demonstration A");
  await expect(page.getByLabel("Delay in minutes")).toHaveValue("45");
  await expect(page.getByRole("heading", { name: "Details to confirm" })).toHaveCount(0);
  expect(await (await request.get(`/api/v1${root}/incidents`, { headers })).json()).toHaveLength(1);
  expect(activeState(await snapshot())).toEqual(activeState(baseline));
  await page.screenshot({ path: info.outputPath("hebrew-facts.png"), fullPage: true });
});

test("LIVE-NUMBERED extracts the explicit equipment unit and persists it on approval", async ({ page, request }, info) => {
  test.skip(!enabled || !live || info.project.name !== "chromium", "Requires the live Gemini provider.");
  test.setTimeout(160000);
  const headers = await manager(page, request, "live-numbered");
  const { root, baseline, snapshot } = await seed(request, headers, "F2");
  const text = "Portable Projector unit #2 is unavailable on April 15, 2027, from 10:30 to 13:00. Unit #1 remains operational. Preserve both demonstrations and their resource requirements. Their times and rooms are flexible.";
  await report(page, root, text);
  await expect(page.getByLabel("Unavailable units", { exact: false })).toHaveValue("1");
  await expect(page.getByLabel("Equipment unit numbers (optional)", { exact: false })).toHaveValue("2");
  expect(activeState(await snapshot())).toEqual(activeState(baseline));
  await page.screenshot({ path: info.outputPath("numbered-facts.png"), fullPage: true });
  const result = await generate(page);
  expect(result.proposals.length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Review and approve" }).click();
  const applied = page.waitForResponse(row => row.url().endsWith("/approve") && row.request().method() === "POST");
  await page.getByRole("button", { name: "Approve changes" }).click();
  const response = await applied;
  expect(response.ok(), await response.text()).toBe(true);
  const approved = await snapshot();
  expect(approved.validation.feasible).toBe(true);
  expect(approved.resources.find(row => row.kind === "EQUIPMENT")?.outages[0]).toMatchObject({ unavailable_quantity: 1, unit_numbers: [2] });
});

test("GEO-TIMELINE adjacent 30, 45 and 60 minute activities align at both zoom levels", async ({ page, request }, info) => {
  test.skip(!canRunCompletion(info.project.name), "Requires the controlled Chromium run.");
  const headers = await manager(page, request, "timeline-geometry");
  const { root, snapshot, at } = await seed(request, headers, "F2");
  const initial = await snapshot();
  const room = initial.resources.find(row => row.code === "ROOM-A")!;
  const slots = [["Briefing", "09:00", "09:30", 0, 30], ["Workshop", "09:30", "10:15", 30, 45],
    ["Panel", "10:15", "11:15", 75, 60]] as const;
  await request.patch(`/api/v1${root}/activities/${initial.activities.find(row => row.room_id === room.id)!.id}`, {
    headers: { ...headers, "If-Match": String(initial.event.version) }, data: { status: "CANCELLED" },
  }).then(response => expect(response.ok()).toBe(true));
  for (const [index, [title, from, to]] of slots.entries()) {
    const response = await request.post(`/api/v1${root}/activities`, {
      headers: { ...headers, "If-Match": String(initial.event.version + index + 1) },
      data: { code: `GEO-${index}`, title, starts_at: at(from), ends_at: at(to), room_id: room.id },
    });
    expect(response.status(), await response.text()).toBe(201);
  }
  await page.goto(`${root}/schedule`);
  const zoom = page.getByRole("slider", { name: "Zoom" });
  const track = page.locator(".schedule-track").first();
  const initialWidth = (await track.boundingBox())!.width;
  for (const [key, zoomed] of [["Home", false], ["End", true]] as const) {
    await zoom.focus();
    await zoom.press(key);
    await expect.poll(async () => (await track.boundingBox())!.width).toBeGreaterThanOrEqual(zoomed ? initialWidth * 2 : initialWidth);
    const bounds = (await track.boundingBox())!;
    let priorEnd = bounds.x;
    for (const [title, from, to, startMinutes, duration] of slots) {
      const card = page.getByRole("button", { name: `${title}, ${from}–${to}` });
      const rectangle = (await card.boundingBox())!;
      expect(Math.abs(rectangle.x - bounds.x - bounds.width * startMinutes / 480)).toBeLessThan(1);
      expect(Math.abs(rectangle.width - bounds.width * duration / 480)).toBeLessThan(1);
      expect(Math.abs(rectangle.x - priorEnd)).toBeLessThan(1);
      priorEnd = rectangle.x + rectangle.width;
    }
    await page.screenshot({ path: info.outputPath(zoomed ? "adjacent-zoomed.png" : "adjacent-normal.png"), fullPage: true });
  }
});

test("LOCK-SAVED removing reviewed incident locks keeps the saved activity lock", async ({ page, request }, info) => {
  test.skip(!canRunCompletion(info.project.name), "Requires the controlled Chromium run.");
  test.setTimeout(60000);
  const headers = await manager(page, request, "saved-lock");
  const { root, snapshot } = await seed(request, headers, "F2");
  const prior = await snapshot();
  const activity = prior.activities.find(row => row.code === "QA-0")!;
  const locked = await request.patch(`/api/v1${root}/activities/${activity.id}`, {
    headers: { ...headers, "If-Match": String(prior.event.version) }, data: { locked: true },
  });
  expect(locked.ok(), await locked.text()).toBe(true);
  const baseline = await snapshot();
  await report(page, root, reports.locked);
  const saved = page.getByRole("checkbox", { name: /Product Demonstration A.*saved lock/ });
  await expect(saved).toBeChecked();
  await expect(saved).toBeDisabled();
  await page.getByRole("checkbox", { name: "Product Demonstration B", exact: true }).uncheck();
  const result = await generate(page);
  expect(result.status).toBe("INFEASIBLE");
  expect(result.proposals).toHaveLength(0);
  expect(activeState(await snapshot())).toEqual(activeState(baseline));
});
