import { Badge } from "./ui/Badge";

const statusTone: Record<string, "neutral" | "action" | "verified" | "warning" | "conflict" | "blue"> = {
  READY: "verified",
  COMPLETED: "blue",
  REVIEW_REQUIRED: "warning",
  GENERATING: "action",
  INTERPRETING: "action",
  LIVE: "verified",
  DRAFT: "action",
  CONFIRMED: "verified",
  AT_RISK: "warning",
  OPEN: "blue",
  ANALYZING: "action",
  NEEDS_CLARIFICATION: "warning",
  OPTIONS_READY: "verified",
  NO_FEASIBLE_SOLUTION: "conflict",
  FAILED: "conflict",
  RESOLVED: "verified",
  CANCELLED: "neutral",
  VALIDATED: "verified",
  APPROVED: "blue",
  STALE: "warning",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={statusTone[status] ?? "neutral"}>{status.replaceAll("_", " ")}</Badge>;
}

