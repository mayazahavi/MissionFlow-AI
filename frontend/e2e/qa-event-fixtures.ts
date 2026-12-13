import { expect, type APIRequestContext, type Page } from "@playwright/test";
import type { EventSnapshot } from "../src/lib/types";

export async function manager(page: Page, request: APIRequestContext, label: string) {
  const password = "Round3BrowserFixture123!";
  const response = await request.post("/api/v1/auth/register", { data: {
    full_name: "Round 3 Reviewer", email: `${label}-${Date.now()}@example.com`, password, password_confirmation: password,
  } });
  expect(response.status()).toBe(201);
  const { access_token } = await response.json();
  await page.addInitScript(value => sessionStorage.setItem("missionflow_token", value), access_token);
  return { Authorization: `Bearer ${access_token}` };
}

export const f1 = [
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

export async function seed(request: APIRequestContext, headers: Record<string, string>, fixture: "F1" | "F1-B" | "F1-C" | "F2", panelGap = 0) {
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
