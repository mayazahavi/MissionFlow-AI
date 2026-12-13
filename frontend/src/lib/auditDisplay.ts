import type { AuditEvent } from "./types";

const labels: Record<string, string> = {
  starts_at: "Start time", ends_at: "End time", start: "Available from", end: "Available until",
  room_id: "Room", venue_id: "Venue", resource_id: "Resource", restored_at: "Restored at",
  timezone: "Time zone", is_active: "Active", assignment_resource_ids: "Assignments",
  duration_minutes: "Duration (minutes)", setup_minutes: "Setup (minutes)", teardown_minutes: "Teardown (minutes)",
  minimum_gap_minutes: "Minimum gap (minutes)", minimum_room_gap_minutes: "Room turnover (minutes)",
  metadata_json: "Resource details", metadata: "Resource details", activity_id: "Activity",
  predecessor_id: "Preceding activity", successor_id: "Following activity", other_activity_id: "Other activity",
  exclusive_activity_ids: "Exclusive activities", non_overlap: "Activities that must stay separate",
};

export function auditLabel(value: string) {
  const words = value.toLowerCase().replaceAll("_", " ");
  return labels[value] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

export function auditAction(row: AuditEvent) {
  if (row.action === "PROPOSAL_APPROVED") return row.incident_id ? "Recovery plan approved" : "Schedule approved";
  if (row.action === "RESOURCE_RESTORED") return "Resource availability restored";
  return auditLabel(row.action);
}

export function auditSubject(row: AuditEvent) {
  const names = row.diff.flatMap(change => {
    if (change.activity_title) return [change.activity_title];
    for (const value of [change.after, change.before]) {
      if (value && typeof value === "object") {
        if ("title" in value && typeof value.title === "string") return [value.title];
        if ("name" in value && typeof value.name === "string") return [value.name];
      }
    }
    return [];
  });
  const unique = [...new Set(names)];
  return unique.length > 1 ? `${unique[0]} + ${unique.length - 1} more` : unique[0];
}
