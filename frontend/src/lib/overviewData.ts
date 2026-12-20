import type { Activity, EventSnapshot, Resource } from "./types";
import { incidentStage } from "./incidentDisplay";
import { localInput } from "./utils";

export type ScheduledActivity = Activity & { starts_at: string; ends_at: string; room_id: string };

export function scheduledActivities(activities: Activity[]) {
  return activities.filter((activity): activity is ScheduledActivity =>
    activity.status !== "CANCELLED" && Boolean(activity.room_id && activity.starts_at && activity.ends_at))
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
}

export function overviewReadinessChecks(snapshot: EventSnapshot, roomCount: number, activityCount: number, scheduledCount: number) {
  const { event, validation } = snapshot;
  return [
    { label: "Event details", action: "Edit event details", done: Boolean(event.name && event.starts_at && event.ends_at), path: "settings" },
    { label: "Rooms configured", action: "Configure rooms", done: roomCount > 0, path: "resources" },
    { label: "Activities defined", action: "Add activities", done: activityCount > 0, path: "schedule" },
    { label: "Times and rooms assigned", action: "Assign times and rooms", done: activityCount > 0 && scheduledCount === activityCount, path: "schedule" },
    { label: "Required staff and equipment assigned", action: "Review required assignments",
      done: activityCount > 0 && scheduledCount === activityCount && !validation.violations.some(issue => ["UNASSIGNED_STAFF", "UNASSIGNED_EQUIPMENT", "REQUIRED_ROLE_MISSING", "REQUIRED_CAPABILITY_MISSING"].includes(issue.code)), path: "schedule" },
    { label: "Schedule validated", action: "Validate schedule", done: event.status === "READY" && validation.feasible, path: "schedule" },
  ];
}

export function eventDay(timestamp: number, timezone: string) {
  return localInput(new Date(timestamp).toISOString(), timezone).slice(0, 10);
}

export function approvedOutages(resources: Resource[], from: number, until: number) {
  return resources.flatMap(resource => (resource.outages ?? []).flatMap(outage => {
    const starts = Date.parse(outage.starts_at);
    const ends = Math.min(Date.parse(outage.ends_at), outage.restored_at ? Date.parse(outage.restored_at) : Infinity);
    return starts < until && ends > from && starts < ends ? [{ resource, incidentId: outage.incident_id, starts, ends }] : [];
  })).sort((a, b) => a.starts - b.starts);
}

export function incidentWorkload(incidents: Parameters<typeof incidentStage>[0][], eventVersion: number, now = Date.now()) {
  const totals = { review: 0, working: 0, ready: 0, resolved: 0 };
  for (const incident of incidents) {
    const stage = incidentStage(incident, eventVersion, now);
    if (stage !== "cancelled") totals[stage]++;
  }
  return totals;
}
