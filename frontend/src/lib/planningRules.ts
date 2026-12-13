import type { PlanningRules } from "./types";
import { formatDate, formatTime } from "./utils";

export function summarizePlanningRules(rules: PlanningRules | undefined, timezone: string,
  activityName: (id: string) => string, roomName: (id: string) => string) {
  if (!rules) return [];
  const stamp = (value: string) => {
    if (timezone) {
      try { return `${formatDate(value, timezone)} · ${formatTime(value, timezone)}`; }
      catch { /* Show the explicit offset until a valid event time zone is chosen. */ }
    }
    return value;
  };
  return [
    ...rules.dependencies.map(row => `${activityName(row.predecessor_id)} must finish before ${activityName(row.successor_id)} starts${row.minimum_gap_minutes ? `, with at least ${row.minimum_gap_minutes} minutes between them` : ""}.`),
    ...rules.exclusive_activity_ids.map(id => `${activityName(id)} must run without any other session at the same time.`),
    ...rules.non_overlap.map(row => `${activityName(row.activity_id)} and ${activityName(row.other_activity_id)} must run separately.`),
    ...(rules.minimum_room_gap_minutes ? [`Allow at least ${rules.minimum_room_gap_minutes} minutes between bookings in each room.`] : []),
    ...(rules.constraints ?? []).flatMap(rule => {
      const name = activityName(rule.activity_id);
      return [
        rule.preserve && `Keep ${name} in its current slot and room.`,
        rule.room_id && `${name} must use ${roomName(rule.room_id)}.`,
        rule.fixed_start && `${name} must start at ${stamp(rule.fixed_start)}.`,
        rule.fixed_end && `${name} must finish at ${stamp(rule.fixed_end)}.`,
        rule.earliest_start && `${name} must start at or after ${stamp(rule.earliest_start)}.`,
        rule.latest_end && `${name} must finish by ${stamp(rule.latest_end)}.`,
        rule.preferred_room_id && `Prefer ${roomName(rule.preferred_room_id)} for ${name}.`,
        rule.preferred_start && `Prefer ${stamp(rule.preferred_start)} for ${name}.`,
      ].filter((line): line is string => typeof line === "string");
    }),
    ...(rules.preferences ?? []).map(note => `Preference · ${note}`),
  ];
}
