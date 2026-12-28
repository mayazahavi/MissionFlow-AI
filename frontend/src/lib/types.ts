export type UserRole = "MANAGER" | "VIEWER";
export type EventStatus = "DRAFT" | "READY" | "LIVE" | "COMPLETED" | "ARCHIVED";
export type ResourceKind = "ROOM" | "STAFF" | "EQUIPMENT";
export type AssistantConversation = { id: string; title: string; updated_at: string; version: number };
export type AssistantTurn = AssistantAnswer & { question: string };
export type AssistantHistory = AssistantConversation & { messages: AssistantTurn[] };
export type AssistantQuestion = {
  page: string;
  guide: string;
  event_id?: string;
  question: string;
  conversation_id?: string;
  base_version: number;
};
export type AssistantAnswer = {
  answer: string;
  destination: "none" | "events" | "create" | "overview" | "schedule" | "resources"
    | "incidents" | "simulations" | "history" | "settings";
};
export type IncidentStatus =
  | "OPEN"
  | "ANALYZING"
  | "INTERPRETING"
  | "REVIEW_REQUIRED"
  | "CONFIRMED"
  | "GENERATING"
  | "NEEDS_CLARIFICATION"
  | "OPTIONS_READY"
  | "NO_FEASIBLE_SOLUTION"
  | "FAILED"
  | "RESOLVED"
  | "CANCELLED";

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
}

export interface Venue {
  id: string;
  name: string;
  address: string;
  notes: string;
}

export interface EventSummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  timezone: string;
  starts_at: string;
  ends_at: string;
  status: EventStatus;
  version: number;
  venues: Venue[];
  activity_count: number;
  expected_attendance: number | null;
  created_at: string;
  updated_at: string;
}

export interface Resource {
  id: string;
  event_id: string;
  venue_id: string | null;
  code: string;
  name: string;
  kind: ResourceKind;
  capacity: number | null;
  quantity: number;
  capabilities: string[];
  availability: Array<{ start: string; end: string }>;
  outages: Array<Unavailability & { incident_id: string; restored_at: string | null; total_quantity?: number | null }>;
  effective_capacity?: [starts_at: string, ends_at: string, available_units: number][];
  metadata_json: Record<string, unknown>;
  is_active: boolean;
}

export interface Assignment {
  id: string;
  resource_id: string;
  units: number;
  role: string;
  required_capability: string;
}

export interface Activity {
  id: string;
  event_id: string;
  code: string;
  title: string;
  description: string;
  starts_at: string | null;
  ends_at: string | null;
  duration_minutes: number | null;
  room_id: string | null;
  expected_attendance: number;
  priority: number;
  locked: boolean;
  setup_minutes: number;
  teardown_minutes: number;
  status: "CONFIRMED" | "AT_RISK" | "CANCELLED";
  required_capabilities: string[];
  resource_requirements?: ResourceRequirement[];
  assignments: Assignment[];
}

export interface ResourceRequirement {
  kind: "STAFF" | "EQUIPMENT";
  role: string;
  capability: string;
  units: number;
}

export interface Dependency {
  id: string;
  predecessor_id: string;
  successor_id: string;
  minimum_gap_minutes: number;
}

export interface Violation {
  rule_id: "C1" | "C2" | "C3" | "C4" | "C5" | "SIM_ROOM_UNAVAILABLE";
  code: string;
  message: string;
  severity: "ERROR" | "WARNING";
  activity_ids: string[];
  resource_ids: string[];
  interval_start: string | null;
  interval_end: string | null;
  details: Record<string, unknown>;
}

export interface ValidationResult {
  feasible: boolean;
  violations: Violation[];
  checked_rules: string[];
}

export interface EventSnapshot {
  planning_rules?: PlanningRules;
  event: EventSummary;
  resources: Resource[];
  activities: Activity[];
  dependencies: Dependency[];
  validation: ValidationResult;
}

export interface Incident {
  id: string;
  event_id: string;
  activity_id: string | null;
  raw_text: string;
  type: string | null;
  status: IncidentStatus;
  interpretation: IncidentFacts | null;
  confirmed_facts: IncidentFacts | null;
  interpretation_version: number | null;
  recovery_plans_valid_until: string | null;
  analysis_needs_review: boolean;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface ActivityChange {
  activity_id: string;
  starts_at?: string;
  ends_at?: string;
  room_id?: string | null;
  assignment_resource_ids?: string[];
  assignments?: Omit<Assignment, "id">[];
}

export interface Proposal {
  id: string;
  incident_id: string | null;
  kind: 'schedule' | 'recovery';
  event_id: string;
  base_version: number;
  title: string;
  summary: string;
  changes: ActivityChange[];
  validation: ValidationResult;
  impact: {
    changed_activities: number;
    total_delay_minutes: number;
    room_moves: number;
    room_assignments?: number;
    total_advance_minutes?: number;
    absolute_shift_minutes?: number;
    equipment_reassignments?: number;
    activities_scheduled?: number;
    staff_reassignments: number;
    disruption_score: number;
    diff?: ChangeDiff[];
  };
  score: number;
  status: "VALIDATED" | "APPROVED" | "REJECTED" | "STALE";
  explanation: string;
  agent_metadata: {
    provider: string;
    model: string;
    simulated: boolean;
    tradeoffs?: string[];
    computed_tradeoffs?: string[];
    decision_summary?: string | null;
    advisory_errors?: Record<string, string>;
    operational_notes?: string[];
    reviewed_requirements?: string[];
    protected_activities?: string[];
    outage?: Unavailability | null;
    narration_error?: string | null;
    response_preference?: ResponsePreference;
  };
  created_at: string;
  approved_at: string | null;
}

export interface AnalyzeResponse {
  incident: Incident;
  proposals: Proposal[];
  provider_mode: string;
  simulated: boolean;
}

export interface AuditEvent {
  id: string;
  event_id: string;
  incident_id: string | null;
  proposal_id: string | null;
  actor_id: string;
  actor_name?: string;
  action: string;
  origin: string;
  old_version: number;
  new_version: number;
  diff: ChangeDiff[];
  request_id: string | null;
  created_at: string;
}

export interface SimulationImpact {
  changed_activities: number;
  total_delay_minutes: number;
  total_advance_minutes: number;
  absolute_shift_minutes: number;
  room_moves: number;
  staff_reassignments: number;
  equipment_reassignments: number;
  disruption_score: number;
}

export interface SimulationResult {
  event_id: string;
  base_version: number;
  isolated: true;
  active_plan_unchanged: true;
  validation: ValidationResult;
  affected_activity_ids: string[];
  hypothetical_diff: ChangeDiff[];
  alternatives?: ChangeDiff[][];
  alternative_titles?: string[];
  alternative_impacts?: SimulationImpact[];
  alternative_tradeoffs?: string[][];
  hypothetical_impact?: SimulationImpact;
  effective_capacity?: Record<string, [string, string, number][]>;
  outage_windows?: { resource_id: string; starts_at: string; ends_at: string; hypothetical: boolean }[];
  search_status?: string;
  search_reason?: string | null;
  explanation?: { summary: string; tradeoffs: string[] };
  narration_error?: string | null;
  narration_retry_token?: string | null;
}

export interface ApiErrorShape {
  detail?:
    | string
    | {
        code?: string;
        message?: string;
        validation?: ValidationResult;
        retryable?: boolean;
        request_id?: string;
        field_errors?: { field: string; message: string }[];
      }
    | Array<{ msg: string; loc: string[] }>;
}



export interface Unavailability {
  unavailable_quantity?: number | null;
  unit_numbers?: number[];
  resource_id: string;
  starts_at: string;
  ends_at: string;
}

export interface IncidentFacts {
  type: string;
  activity_id?: string | null;
  delay_minutes?: number | null;
  unavailability?: Unavailability | null;
  preserve_activity_ids?: string[];
  clarification_questions?: string[];
  planning_rules?: PlanningRules;
  unsupported_requirements?: string[];
  reported_unavailability?: Partial<Unavailability> | null;
}

export interface ChangeDiff {
  decision?: { title: string; explanation: string; impact: Omit<Proposal["impact"], "diff"> };
  activity_id?: string;
  activity_title?: string;
  fields?: Record<string, { before: unknown; after: unknown }>;
  before?: unknown;
  after?: unknown;
}

export interface ResponsePreference {
  language: "en" | "he";
  explicit: boolean;
}

export interface DraftContent {
  response_preference?: ResponsePreference;
  name?: string | null;
  description?: string | null;
  venue?: string | null;
  timezone?: string | null;
  timezone_suggestion?: string | null;
  local_starts_at?: string | null;
  local_ends_at?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  expected_attendance?: number | null;
  activities: { draft_id?: string | null; title: string; duration_minutes: number | null; attendance: number | null; requirements: string[]; resource_requirements?: ResourceRequirement[] }[];
  resource_placeholders: { draft_id?: string | null; kind: ResourceKind; name: string; capacity: number | null; quantity: number | null; capabilities?: string[]; roles?: string[]; confirmed?: boolean; availability?: { start?: string | null; end?: string | null; local_start?: string | null; local_end?: string | null }[] }[];
  availability_questions?: Record<string, string>;
  planning_rules?: PlanningRules;
  unresolved_requirements?: string[];
  missing_fields: string[];
  clarification_questions: string[];
}

export interface PlanningRules {
  dependencies: { predecessor_id: string; successor_id: string; minimum_gap_minutes: number }[];
  exclusive_activity_ids: string[];
  non_overlap: { activity_id: string; other_activity_id: string }[];
  minimum_room_gap_minutes?: number;
  preferences?: string[];
  constraints?: { activity_id: string; room_id?: string | null; preferred_room_id?: string | null;
    earliest_start?: string | null; latest_end?: string | null; fixed_start?: string | null;
    fixed_end?: string | null; preferred_start?: string | null; preserve?: boolean }[];
}

export interface DraftSession {
  id: string;
  version: number;
  draft: DraftContent;
  changed_fields?: string[];
}

export interface PlanResult {
  response_preference?: ResponsePreference;
  status: string;
  base_version: number;
  proposals: Proposal[];
  questions?: string[];
  reason?: string;
}

export interface Hypothesis {
  response_preference?: ResponsePreference;
  changes: ActivityChange[];
  unavailability: Unavailability[];
  clarification_questions: string[];
  planning_rules?: PlanningRules;
}
