import type {
  Activity,
  AnalyzeResponse,
  ApiErrorShape,
  AssistantAnswer,
  AssistantConversation,
  AssistantHistory,
  AssistantQuestion,
  AuditEvent,
  EventSnapshot,
  DraftContent,
  DraftSession,
  Hypothesis,
  IncidentFacts,
  PlanResult,
  PlanningRules,
  ValidationResult,
  EventSummary,
  Incident,
  Proposal,
  Resource,
  ResponsePreference,
  SimulationResult,
  User,
} from "./types";

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ?? "/api/v1"
).replace(/\/$/, "");

// Start a sleeping web service while the user fills in the form. This is a
// single, anonymous request. Authentication never waits for it or retries it.
export function prepareAuthentication() {
  if (!import.meta.env.PROD || !API_BASE_URL.startsWith("https://")) return;
  void fetch(new URL("/health", API_BASE_URL), {
    credentials: "omit",
    signal: AbortSignal.timeout(90_000),
  }).catch(() => { /* The actual sign-in request reports connection failures. */ });
}

export class ApiError extends Error {
  status: number;
  code?: string;
  validation?: ApiErrorShape;

  constructor(status: number, body: ApiErrorShape, retryAfter?: string | null) {
    const detail = body.detail;
    const message =
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((item) => item.msg).join(" · ")
          : detail?.field_errors?.map((item) => `${item.field.split(".").at(-1)}: ${item.message}`).join(" · ") || detail?.message || `Request failed (${status})`;
    const seconds = Number(retryAfter);
    const minutes = Math.ceil(seconds / 60);
    const wait = seconds < 60 ? `${seconds} second${seconds === 1 ? "" : "s"}` : `${minutes} minute${minutes === 1 ? "" : "s"}`;
    super(retryAfter && Number.isInteger(seconds) && seconds > 0 ? `${message} Suggested wait: ${wait}.` : message);
    this.status = status;
    this.code = !Array.isArray(detail) && typeof detail === "object" ? detail?.code : undefined;
    this.validation = body;
  }
}

function getToken() {
  return window.sessionStorage.getItem("missionflow_token");
}

const expiredSessionListeners = new Set<() => void>();

export function onSessionExpired(listener: () => void) {
  expiredSessionListeners.add(listener);
  return () => { expiredSessionListeners.delete(listener); };
}

async function request<T>(
  path: string,
  init: RequestInit & { version?: number } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body != null) headers.set("Content-Type", "application/json");
  const token = path === "/auth/login" || path === "/auth/register" ? null : getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.version !== undefined) headers.set("If-Match", String(init.version));
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    if (token && token !== getToken()) throw new DOMException("The session changed.", "AbortError");
    throw new ApiError(0, { detail: "Couldn’t connect to MissionFlow AI. Check your connection and try again." });
  }
  if (token && token !== getToken()) throw new DOMException("The session changed.", "AbortError");
  if (!response.ok) {
    let body: ApiErrorShape = { detail: `Request failed (${response.status})` };
    try {
      body = (await response.json()) as ApiErrorShape;
    } catch {
      // Preserve the generic error when the server did not return JSON.
    }
    if (token && token !== getToken()) throw new DOMException("The session changed.", "AbortError");
    const retryAfter = [429, 503, 504].includes(response.status) ? response.headers.get("Retry-After") : null;
    if (response.status === 401 && token) {
      expiredSessionListeners.forEach(listener => listener());
    }
    throw new ApiError(response.status, body, retryAfter);
  }
  if (response.status === 204) return undefined as T;
  const body = (await response.json()) as T;
  if (token && token !== getToken()) throw new DOMException("The session changed.", "AbortError");
  return body;
}

type TokenResponse = { access_token: string; token_type: "bearer"; user: User };

function conversationPath(eventId?: string, id?: string) {
  const path = "/assistant/conversations" + (id ? "/" + encodeURIComponent(id) : "");
  return eventId ? path + "?event_id=" + encodeURIComponent(eventId) : path;
}

function send<T>(path: string, payload?: unknown, version?: number, method = "POST") {
  return request<T>(path, { method, version, body: payload === undefined ? undefined : JSON.stringify(payload) });
}

export const api = {
  register: (full_name: string, email: string, password: string, password_confirmation: string) =>
    send<TokenResponse>("/auth/register", { full_name, email, password, password_confirmation }),
  lifecycle: (id: string, action: "activate" | "complete" | "archive", version: number) =>
    send<EventSummary>(`/events/${id}/${action}`, undefined, version),
  interpretDraft: (text: string) => send<DraftSession>("/event-drafts/interpret", { text }),
  askAssistant: (payload: AssistantQuestion, signal: AbortSignal) =>
    request<AssistantAnswer & { conversation: AssistantConversation }>("/assistant", {
      method: "POST", body: JSON.stringify(payload), signal,
    }),
  conversations: (eventId: string | undefined, signal: AbortSignal) =>
    request<AssistantConversation[]>(conversationPath(eventId), { signal }),
  conversation: (id: string, eventId: string | undefined, signal: AbortSignal) =>
    request<AssistantHistory>(conversationPath(eventId, id), { signal }),
  deleteConversation: (id: string, eventId?: string) =>
    request<void>(conversationPath(eventId, id), { method: "DELETE" }),
  clarifyDraft: (id: string, base_version: number, draft: DraftContent, text: string) =>
    send<DraftSession>(`/event-drafts/${id}/clarify`, { text, base_version, draft }),
  readDraft: (id: string) => request<DraftSession>(`/event-drafts/${id}`),
  saveDraftEdits: (id: string, base_version: number, draft: DraftContent) =>
    send<DraftSession>(`/event-drafts/${id}`, { base_version, draft }, undefined, "PATCH"),
  createActivity: (id: string, version: number, body: Record<string, unknown>) =>
    send<Activity>(`/events/${id}/activities`, body, version),
  deleteActivity: (id: string, activity: string, version: number) =>
    send<void>(`/events/${id}/activities/${activity}`, undefined, version, "DELETE"),
  validate: (id: string) => send<ValidationResult>(`/events/${id}/activities/validate`),
  schedulePreviews: (id: string) => request<Proposal[]>(`/events/${id}/schedule/proposals`),
  savePlanningRules: (id: string, version: number, rules: PlanningRules) =>
    send<EventSummary>(`/events/${id}/planning-rules`, rules, version, "PATCH"),
  explainProposal: (id: string) => send<Proposal>(`/proposals/${id}/explain`),
  rejectProposal: (id: string) => send<Proposal>(`/proposals/${id}/reject`),
  plan: (id: string, version: number, text: string, previous_response_preference?: ResponsePreference) =>
    send<PlanResult>(`/events/${id}/schedule/plan`, { text, previous_response_preference }, version),
  updateResource: (id: string, resource: string, version: number, body: Record<string, unknown>) =>
    send<Resource>(`/events/${id}/resources/${resource}`, body, version, "PATCH"),
  restoreResource: (id: string, resource: string, incident: string, version: number) =>
    send<Resource>(`/events/${id}/resources/${resource}/outages/${incident}/restore`, undefined, version),
  deleteResource: (id: string, resource: string, version: number) =>
    send<void>(`/events/${id}/resources/${resource}`, undefined, version, "DELETE"),
  incident: (id: string) => request<Incident>(`/incidents/${id}`),
  confirmIncident: (id: string, base_version: number, facts: IncidentFacts) =>
    send<Incident>(`/incidents/${id}/confirm`, { base_version, facts }),
  generate: (id: string) => send<PlanResult & { incident: Incident }>(`/incidents/${id}/generate`),
  cancelIncident: (id: string) => send<Incident>(`/incidents/${id}/cancel`),
  interpretScenario: (id: string, text: string, answers: string[], base_version: number,
    previous_hypothesis?: Hypothesis, signal?: AbortSignal) =>
    request<{ base_version: number; hypothesis: Hypothesis }>(`/events/${id}/simulate/interpret`, {
      method: "POST", body: JSON.stringify({ text, answers, base_version, previous_hypothesis }), signal,
    }),

  login: (email: string, password: string) =>
    request<{ access_token: string; token_type: "bearer"; user: User }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  me: (signal?: AbortSignal) => request<User>("/auth/me", { signal }),
  capabilities: () =>
    request<{
      ai_provider: string;
      ai_model: string;
      simulated: boolean;
      ai_configured: boolean;
      max_proposals: number;
      hard_constraints: string[];
    }>("/system/capabilities"),
  events: () => request<EventSummary[]>("/events"),
  createEvent: (payload: Record<string, unknown>, idempotencyKey?: string) =>
    request<EventSummary>("/events", {
      method: "POST", body: JSON.stringify(payload),
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    }),
  snapshot: (eventId: string) => request<EventSnapshot>(`/events/${eventId}/snapshot`),
  updateEvent: (eventId: string, version: number, payload: Record<string, unknown>) =>
    request<EventSummary>(`/events/${eventId}`, {
      method: "PATCH",
      version,
      body: JSON.stringify(payload),
    }),
  createResource: (eventId: string, version: number, payload: Record<string, unknown>) =>
    request<Resource>(`/events/${eventId}/resources`, {
      method: "POST",
      version,
      body: JSON.stringify(payload),
    }),
  updateActivity: (
    eventId: string,
    activityId: string,
    version: number,
    payload: Record<string, unknown>,
  ) =>
    request<Activity>(`/events/${eventId}/activities/${activityId}`, {
      method: "PATCH",
      version,
      body: JSON.stringify(payload),
    }),
  incidents: (eventId: string) => request<Incident[]>(`/events/${eventId}/incidents`),
  createIncident: (eventId: string, rawText: string, activityId?: string, idempotencyKey?: string) =>
    request<Incident>(`/events/${eventId}/incidents`, {
      method: "POST",
      body: JSON.stringify({ raw_text: rawText, activity_id: activityId || null }),
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    }),
  analyzeIncident: (incidentId: string, text?: string) =>
    send<AnalyzeResponse>(`/incidents/${incidentId}/${text ? "clarify" : "interpret"}`, text ? { text } : undefined),
  proposals: (incidentId: string) =>
    request<Proposal[]>(`/incidents/${incidentId}/proposals`),
  approveProposal: (proposalId: string, baseVersion: number, kind: "recovery" | "schedule" = "recovery") =>
    request<{
      event_id: string;
      previous_version: number;
      new_version: number;
      audit_id: string;
      proposal_id: string;
    }>(`/${kind === "schedule" ? "schedule-proposals" : "proposals"}/${proposalId}/approve`, {
      method: "POST",
      body: JSON.stringify({ base_version: baseVersion }),
    }),
  simulate: (eventId: string, payload: Record<string, unknown>, signal?: AbortSignal) =>
    request<SimulationResult>(`/events/${eventId}/simulate`, {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    }),
  narrateScenario: (eventId: string, token: string, signal?: AbortSignal) =>
    request<NonNullable<SimulationResult["explanation"]>>(`/events/${eventId}/simulate/narrate`, {
      method: "POST", body: JSON.stringify({ token }), signal,
    }),
  history: (eventId: string) => request<AuditEvent[]>(`/events/${eventId}/history`),
};

