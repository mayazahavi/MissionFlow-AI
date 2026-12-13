import type { EventSnapshot, Incident } from "./types";

type RecoveryState = Pick<Incident, "status" | "interpretation_version" | "recovery_plans_valid_until">;

export function plansNeedRefresh(incident: RecoveryState, eventVersion: number, now = Date.now()) {
  return incident.status === "OPTIONS_READY" && (incident.interpretation_version !== eventVersion ||
    !incident.recovery_plans_valid_until || Date.parse(incident.recovery_plans_valid_until) <= now);
}

export function incidentStage(incident: RecoveryState, eventVersion: number, now = Date.now()): "cancelled" | "resolved" | "review" | "ready" | "working" {
  switch (incident.status) {
    case "CANCELLED": return "cancelled";
    case "RESOLVED": return "resolved";
    case "OPTIONS_READY": return plansNeedRefresh(incident, eventVersion, now) ? "review" : "ready";
    case "ANALYZING":
    case "INTERPRETING":
    case "CONFIRMED":
    case "GENERATING": return "working";
    default: return "review";
  }
}

export function isOpenIncident(incident: Incident) {
  return incident.status !== "RESOLVED" && incident.status !== "CANCELLED";
}

export function incidentTitle(incident: Incident, snapshot: EventSnapshot) {
  const facts = incident.confirmed_facts ?? incident.interpretation;
  const type = facts?.type ?? incident.type;
  const resource = snapshot.resources.find(item => item.id === facts?.unavailability?.resource_id);
  const activity = snapshot.activities.find(item => item.id === (facts?.activity_id ?? incident.activity_id));
  if (resource) return `${resource.name} unavailable`;
  if (type === "SPEAKER_DELAY" && activity) return `${activity.title} speaker delay`;

  const report = incident.raw_text.trim().replace(/\s+/g, " ");
  const firstSentence = report.match(/^.*?[.!?](?=\s|$)/u)?.[0] ?? report;
  if (firstSentence.length <= 76) return firstSentence;
  const excerpt = firstSentence.slice(0, 74);
  const wordEnd = excerpt.lastIndexOf(" ");
  return `${wordEnd > 44 ? excerpt.slice(0, wordEnd) : excerpt}…`;
}

export function incidentStatusLabel(incident: Incident) {
  if (incident.status === "FAILED") return incident.confirmed_facts ? "Planning needs retry" : "Analysis needs retry";
  return undefined;
}
