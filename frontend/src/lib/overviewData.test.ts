import { describe, expect, it } from "vitest";

import { approvedOutages, eventDay, incidentWorkload } from "./overviewData";
import type { IncidentStatus, Resource } from "./types";

describe("overview event data", () => {
  it("recognizes event-local days on both sides of a daylight-saving transition", () => {
    const day = (at: string) => eventDay(Date.parse(at), "America/New_York");
    expect(day("2027-03-14T04:59:59Z")).toBe("2027-03-13");
    expect(day("2027-03-14T05:00:00Z")).toBe("2027-03-14");
    expect(day("2027-03-15T03:59:59Z")).toBe("2027-03-14");
    expect(day("2027-03-15T04:00:00Z")).toBe("2027-03-15");
  });

  it("only includes outage windows that still intersect the displayed period after restoration", () => {
    const resource: Resource = {
      id: "room", event_id: "event", venue_id: null, code: "MAIN", name: "Main Hall", kind: "ROOM",
      capacity: 100, quantity: 1, capabilities: [], availability: [], is_active: true, metadata_json: {},
      outages: [
        { incident_id: "restored", resource_id: "room", starts_at: "2027-03-14T08:00:00Z", ends_at: "2027-03-14T13:00:00Z", restored_at: "2027-03-14T10:00:00Z" },
        { incident_id: "open", resource_id: "room", starts_at: "2027-03-14T11:00:00Z", ends_at: "2027-03-14T13:00:00Z", restored_at: null },
      ],
    };
    const result = approvedOutages([resource], Date.parse("2027-03-14T10:00:00Z"), Date.parse("2027-03-14T12:00:00Z"));
    expect(result.map(window => window.incidentId)).toEqual(["open"]);
  });

  it("counts open stages separately from resolved reports and excludes cancelled ones", () => {
    const statuses: IncidentStatus[] = ["OPEN", "FAILED", "REVIEW_REQUIRED", "ANALYZING", "CONFIRMED", "OPTIONS_READY", "RESOLVED", "CANCELLED"];
    const expires = "2027-03-14T12:00:00Z";
    const rows = statuses.map(status => ({ status, interpretation_version: 2, recovery_plans_valid_until: expires }));
    expect(incidentWorkload(rows, 2, Date.parse(expires) - 1)).toEqual({ review: 3, working: 2, ready: 1, resolved: 1 });
    expect(incidentWorkload(rows, 3, Date.parse(expires) - 1)).toEqual({ review: 4, working: 2, ready: 0, resolved: 1 });
    expect(incidentWorkload(rows, 2, Date.parse(expires))).toEqual({ review: 4, working: 2, ready: 0, resolved: 1 });
  });
});
