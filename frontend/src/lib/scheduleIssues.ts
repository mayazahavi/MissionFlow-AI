import type { Violation } from "./types";

export function scheduleIssueKind(code: string) {
  if (code === "UNSCHEDULED_ACTIVITY" || code === "MISSING_ROOM") return "unscheduled";
  if (code === "UNASSIGNED_STAFF" || code === "UNASSIGNED_EQUIPMENT") return "resources";
  if (code === "EMPTY_SCHEDULE" || code === "MISSING_ACTIVITY_DURATION") return "missing";
  if (/OVERLAP|DOUBLE_BOOKED|OVERBOOKED|TURNAROUND/.test(code)) return "conflict";
  return "validation";
}

export function scheduleIssues(violations: Violation[]) {
  const groups: Record<ReturnType<typeof scheduleIssueKind>, Violation[]> = {
    unscheduled: [], resources: [], missing: [], conflict: [], validation: [],
  };
  for (const issue of violations) groups[scheduleIssueKind(issue.code)].push(issue);
  return groups;
}
