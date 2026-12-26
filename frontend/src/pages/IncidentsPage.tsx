import { DateTimeField } from "../components/DateTimeField";
import { ValidatedForm } from "../components/ValidatedForm";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, ArrowRight, Box, CalendarDays, CheckCircle2, ChevronRight, ClipboardCheck, Clock, DoorOpen, FileText, Layers3, Mic, Plus, RadioTower, Search, Sparkles, UsersRound, type LucideIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { EmptyState, ErrorState, LoadingState } from "../components/Feedback";
import { StatusBadge } from "../components/StatusBadge";
import { AIToolHeader, Failure, PendingCreation, ProposalDetail, ReviewDisclosure, Stepper, WorkflowEventContext, WorkspaceBanner, WorkspaceSectionTitle } from "../components/WorkspaceUI";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { ActionHint } from "../components/ui/ActionHint";
import { Dialog } from "../components/ui/Dialog";
import { useAuth } from "../features/auth/AuthContext";
import { useWorkspace } from "../features/events/WorkspaceContext";
import { useCreationRequest } from "../features/events/useCreationRequest";
import { incidents as incidentGuides, readOnly } from "../features/guidance/guides";
import { api } from "../lib/api";
import { incidentStage, incidentStatusLabel, incidentTitle, isOpenIncident, plansNeedRefresh } from "../lib/incidentDisplay";
import { incidentWorkload } from "../lib/overviewData";
import { queryClient } from "../lib/query";
import { summarizePlanningRules } from "../lib/planningRules";
import type { Incident, IncidentFacts, PlanningRules, Proposal } from "../lib/types";
import { formatDate, formatTime, localInput, timezoneISO } from "../lib/utils";
import "./incidents.css";

const incidentSteps = ["Report", "Review facts", "Compare plans", "Approve"];
const types = [
  ["UNKNOWN", "Choose incident type"], ["SPEAKER_DELAY", "Speaker delay"], ["ROOM_UNAVAILABLE", "Room unavailable"],
  ["STAFF_UNAVAILABLE", "Staff unavailable"], ["EQUIPMENT_UNAVAILABLE", "Equipment unavailable"],
];

const responseStages = [
  { key: "review", label: "Needs attention", Icon: AlertTriangle },
  { key: "working", label: "In progress", Icon: Activity },
  { key: "ready", label: "Plans ready", Icon: ClipboardCheck },
  { key: "resolved", label: "Resolved", Icon: CheckCircle2 },
] as const;

type IncidentFilter = "all" | "open" | ReturnType<typeof incidentStage>;

const reportKinds: Partial<Record<string, { label: string; Icon: LucideIcon }>> = {
  SPEAKER_DELAY: { label: "Speaker delay", Icon: Mic },
  ROOM_UNAVAILABLE: { label: "Room outage", Icon: DoorOpen },
  STAFF_UNAVAILABLE: { label: "Staff outage", Icon: UsersRound },
  EQUIPMENT_UNAVAILABLE: { label: "Equipment outage", Icon: Box },
};

const reportStates: Record<Incident["status"], { label: string; action: string }> = {
  OPEN: { label: "Awaiting review", action: "Review report" },
  ANALYZING: { label: "Analyzing", action: "View analysis" },
  INTERPRETING: { label: "Analyzing", action: "View analysis" },
  REVIEW_REQUIRED: { label: "Facts to review", action: "Review facts" },
  CONFIRMED: { label: "Facts confirmed", action: "Find plans" },
  GENERATING: { label: "Preparing plans", action: "View progress" },
  NEEDS_CLARIFICATION: { label: "More information needed", action: "Add details" },
  OPTIONS_READY: { label: "Plans ready", action: "Compare plans" },
  NO_FEASIBLE_SOLUTION: { label: "No feasible plan", action: "Review incident" },
  FAILED: { label: "Retry needed", action: "Review and retry" },
  RESOLVED: { label: "Resolved", action: "View details" },
  CANCELLED: { label: "Cancelled", action: "View details" },
};

export function IncidentsPage() {
  const { eventId, incidentId } = useParams();
  const location = useLocation();
  if (location.pathname.endsWith("/report")) return <ReportIncident key={eventId} />;
  if (incidentId) return <IncidentRoute key={incidentId} id={incidentId} plans={location.pathname.endsWith("/plans")} />;
  return <IncidentList />;
}

function IncidentList() {
  const { snapshot, canManage } = useWorkspace();
  const event = snapshot.event;
  const query = useQuery({ queryKey: ["incidents", event.id], queryFn: () => api.incidents(event.id),
    refetchInterval: query => query.state.data?.some(row => row.status === "OPTIONS_READY") ? 30_000 : false });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<IncidentFilter>("all");
  const readonly = !canManage || event.status === "COMPLETED" || event.status === "ARCHIVED";
  const root = `/events/${event.id}/incidents`;
  const incidents = query.data ?? [];
  const now = Date.now();
  const counts = incidentWorkload(incidents, event.version, now);
  const needle = search.trim().toLowerCase();
  const reports = incidents.map(row => {
    const facts = row.confirmed_facts ?? row.interpretation;
    const type = facts?.type ?? row.type;
    const kind = type ? reportKinds[type] : undefined;
    const activity = snapshot.activities.find(item => item.id === (facts?.activity_id ?? row.activity_id));
    const title = incidentTitle(row, snapshot);
    const state = plansNeedRefresh(row, event.version, now) ? { label: "Plans need refresh", action: "Review incident" } : reportStates[row.status];
    const status = incidentStatusLabel(row) ?? state.label;
    const relatedActivity = type === "SPEAKER_DELAY" && activity && title === `${activity.title} speaker delay` ? undefined : activity;
    return { row, stage: incidentStage(row, event.version, now), kind, title, activity, relatedActivity, state, status };
  });
  const visible = reports.filter(({ row, stage, title, kind, activity, status }) =>
    (filter === "all" || (filter === "open" ? isOpenIncident(row) : stage === filter)) &&
    [title, row.raw_text, row.id, row.type, kind?.label, activity?.title, status].some(value => value?.toLowerCase().includes(needle)));
  const reportAction = !readonly && <ActionHint text="Start a report for a speaker delay or a room, staff or equipment outage.">
    <Link className="action-link" to={`${root}/report`}><Plus size={17} aria-hidden />Report incident</Link>
  </ActionHint>;
  return <div className="incident-dashboard">
    <WorkspaceBanner title="Incidents" guide={readonly ? readOnly : incidentGuides.list} icon={RadioTower} tone="amber" action={reportAction} />
    {query.isLoading ? <LoadingState label="Loading incidents" /> : query.isError ?
      <ErrorState title="Incidents unavailable" message={query.error.message} onRetry={() => query.refetch()} /> : <>
        <div className="incident-stage-grid" role="group" aria-label="Filter by response stage">
          {responseStages.map(({ key, label, Icon }) => <button key={key} type="button" data-stage={key} aria-pressed={filter === key}
            aria-controls="incident-queue" onClick={() => setFilter(filter === key ? "all" : key)}>
            <span className="incident-stage-icon"><Icon size={19} aria-hidden /></span>
            <span className="incident-stage-summary"><strong>{counts[key]}</strong><span>{label}</span></span>
            <ArrowRight className="incident-stage-arrow" size={15} aria-hidden />
          </button>)}
        </div>
        <section id="incident-queue" className="surface-card incident-queue" aria-labelledby="incident-queue-title">
          <header className="incident-queue-header">
            <div className="incident-queue-title"><h2 id="incident-queue-title">Incident queue</h2><span aria-live="polite">{visible.length === incidents.length ? incidents.length : `${visible.length} / ${incidents.length}`}</span></div>
            {incidents.length > 0 && <div className="incident-queue-filters">
              <label className="search-input"><Search size={16} aria-hidden /><input aria-label="Search incidents" placeholder="Search incidents" value={search} onChange={e => setSearch(e.target.value)} /></label>
              <select className="field-select" aria-label="Incident status" value={filter} onChange={e => setFilter(e.target.value as IncidentFilter)}>
                <option value="all">All statuses</option><option value="open">Open</option>
                {responseStages.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
                <option value="cancelled">Cancelled</option>
              </select>
            </div>}
          </header>
          {!visible.length ? <div className="incident-queue-empty">
            <span>{incidents.length ? <Search size={23} aria-hidden /> : <CheckCircle2 size={23} aria-hidden />}</span>
            <h3>{incidents.length ? "No matching incidents" : "No incidents reported"}</h3>
            {incidents.length > 0 && <button className="text-link" onClick={() => { setSearch(""); setFilter("all"); }}>Clear filters</button>}
          </div> : <>
            <div className="incident-queue-columns" aria-hidden="true"><span>Report</span><span>Status</span><span>Last updated</span><span>Next step</span></div>
            <ul aria-label="Incident reports" className="incident-queue-list">
              {visible.map(({ row, title, kind, relatedActivity, stage, state, status }) => {
                const Icon = kind?.Icon ?? FileText;
                const date = formatDate(row.updated_at, event.timezone);
                const time = formatTime(row.updated_at, event.timezone);
                const action = readonly ? (stage === "ready" ? "View plans" : "View details") : state.action;
                return <li key={row.id}>
                  <Link className="incident-queue-row" data-stage={stage} to={`${root}/${row.id}${stage === "ready" ? "/plans" : ""}`}>
                    <span className="incident-kind-icon"><Icon size={19} aria-hidden /></span>
                    <div className="incident-queue-copy">
                      <strong dir="auto" title={title}>{title}</strong>
                      {(kind || relatedActivity) && <div className="incident-queue-context">
                        {kind && <span>{kind.label}</span>}
                        {relatedActivity && <span className="incident-related-activity" title={relatedActivity.title}><CalendarDays size={13} aria-hidden /><bdi>{relatedActivity.title}</bdi></span>}
                      </div>}
                    </div>
                    <span className="incident-queue-status"><i aria-hidden />{status}</span>
                    <time className="incident-queue-time" dateTime={row.updated_at} aria-label={`Updated ${date} at ${time}`}>{date} · {time}</time>
                    <span className="incident-queue-action"><span>{action}</span><ChevronRight size={16} aria-hidden /></span>
                  </Link>
                </li>;
              })}
            </ul>
          </>}
        </section>
      </>}
  </div>;
}

function ReportIncident() {
  const { snapshot, canManage } = useWorkspace();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const { event, activities } = snapshot;
  const creation = useCreationRequest<{ text: string; activity: string }>(user!.id, `incident:${event.id}`);
  const root = `/events/${event.id}/incidents`;
  const readonly = !canManage || event.status === "COMPLETED" || event.status === "ARCHIVED";

  async function save(payload?: { text: string; activity: string }) {
    if (busy || readonly) return;
    setBusy(true); setError(null);
    try {
      const incident = await creation.send(({ text, activity }, key) => api.createIncident(event.id, text, activity, key), payload);
      await queryClient.invalidateQueries({ queryKey: ["incidents", event.id] });
      toast.success("Incident report saved");
      navigate(`${root}/${incident.id}`);
    } catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const data = new FormData(form.currentTarget);
    void save({ text: String(data.get("text")), activity: String(data.get("activity") || "") });
  }

  return <>
    <WorkspaceBanner title="Report incident" guide={readonly ? readOnly : incidentGuides.report} icon={AlertTriangle} tone="amber" />
    <div className="workspace-steps narrow-form"><Stepper steps={incidentSteps} current={0} /></div>
    {creation.pending ? <PendingCreation busy={busy} error={error} onRetry={() => void save()} /> :
      readonly ? <EmptyState title="This event is read-only" message="Open an existing incident from the incident list." action={<Link className="text-link" to={root}>Back to incidents</Link>} /> :
      <div className="workflow-intake"><ValidatedForm className="surface-card section-pad grid gap-3" onSubmit={submit}>
        <div data-field><label className="field-label" htmlFor="incident-report">What happened?</label><textarea id="incident-report" className="field-textarea" dir="auto" rows={4} name="text" required minLength={3} maxLength={5000} aria-describedby="report-language" placeholder="Describe who or what was affected and when." /><p id="report-language" className="field-hint">Hebrew or English · Include any activities that must stay fixed.</p></div>
        <label><span className="field-label">Related activity (optional)</span><select className="field-select" name="activity" defaultValue={params.get("activity") ?? ""}><option value="">Select an activity</option>{activities.filter(row => row.status !== "CANCELLED").map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
        <Failure error={error} />
        <div className="form-actions"><Link className="text-link" to={root}>Back to incidents</Link><Button type="submit" hint="Save the report and open its review screen. Analysis is the next step." loading={busy}>Save and review</Button></div>
      </ValidatedForm><WorkflowEventContext snapshot={snapshot} /></div>}
  </>;
}

function IncidentRoute({ id, plans }: { id: string; plans: boolean }) {
  const { snapshot } = useWorkspace();
  const [edits, setEdits] = useState({ id, text: "" });
  const query = useQuery({ queryKey: ["incident", id, snapshot.event.id], queryFn: async () => {
    const incident = await api.incident(id);
    if (incident.event_id !== snapshot.event.id) throw Error("This incident does not belong to the selected event.");
    return incident;
  }, refetchInterval: query => query.state.data?.status === "OPTIONS_READY" ? 30_000 : false });
  if (query.isLoading) return <LoadingState label="Loading incident" />;
  if (query.isError || !query.data) return <ErrorState title="Incident unavailable" message={query.error?.message ?? "Incident not found"} onRetry={() => query.refetch()} />;
  return <IncidentFlow key={`${id}-${query.data.updated_at}`} incident={query.data} plansScreen={plans}
    clarification={edits.id === id ? edits.text : ""} setClarification={text => setEdits({ id, text })} />;
}

function IncidentFlow({ incident, plansScreen, clarification, setClarification }: {
  incident: Incident; plansScreen: boolean; clarification: string; setClarification: (text: string) => void;
}) {
  const { snapshot, refetch, canManage } = useWorkspace();
  const navigate = useNavigate();
  const event = snapshot.event;
  const root = `/events/${event.id}/incidents`;
  const incidentPath = `${root}/${incident.id}`;
  const active = snapshot.activities.filter(row => row.status !== "CANCELLED");
  const terminal = !canManage || ["RESOLVED", "CANCELLED"].includes(incident.status) || ["COMPLETED", "ARCHIVED"].includes(event.status);
  const stale = incident.analysis_needs_review || (incident.interpretation_version !== null && incident.interpretation_version !== event.version);
  const refreshPlans = plansNeedRefresh(incident, event.version);
  const hasPlans = incident.status === "RESOLVED" || (incident.status === "OPTIONS_READY" && !refreshPlans);
  const plans = useQuery({ queryKey: ["proposals", incident.id], queryFn: () => api.proposals(incident.id), enabled: hasPlans });
  const initial = incident.confirmed_facts ?? incident.interpretation ?? { type: "UNKNOWN" };
  const [type, setType] = useState(initial.type);
  const [activity, setActivity] = useState(initial.activity_id ?? incident.activity_id ?? "");
  const [delay, setDelay] = useState(initial.delay_minutes?.toString() ?? "");
  const [preserve, setPreserve] = useState(initial.preserve_activity_ids ?? []);
  const [resource, setResource] = useState(initial.unavailability?.resource_id ?? initial.reported_unavailability?.resource_id ?? "");
  const [from, setFrom] = useState(localInput(initial.unavailability?.starts_at, event.timezone));
  const [until, setUntil] = useState(localInput(initial.unavailability?.ends_at, event.timezone));
  const [quantity, setQuantity] = useState(String(initial.unavailability?.unavailable_quantity ?? initial.reported_unavailability?.unavailable_quantity ?? ""));
  const [unitNumbers, setUnitNumbers] = useState((initial.reported_unavailability?.unit_numbers
    ?? initial.unavailability?.unit_numbers ?? []).join(", "));
  const [editingFacts, setEditingFacts] = useState(false);
  const [rules, setRules] = useState<PlanningRules>(initial.planning_rules ?? { dependencies: [], exclusive_activity_ids: [], non_overlap: [] });
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState<unknown>();
  const [selected, setSelected] = useState("");
  const [approve, setApprove] = useState(false);
  const [cancel, setCancel] = useState(false);
  const availablePlans = hasPlans ? plans.data?.filter(row => terminal || row.base_version === event.version) : undefined;
  const current = availablePlans?.find(row => row.id === selected) ?? availablePlans?.[0];
  const generationReady = incident.confirmed_facts && !stale && !editingFacts;
  const affectedResource = snapshot.resources.find(row => row.id === resource);
  const originalStart = active.find(row => row.id === activity)?.starts_at;
  const arrivalBound = (rules.constraints ?? []).reduce<string | undefined>((latest, rule) => {
    const bound = rule.earliest_start;
    if (rule.activity_id !== activity || !bound || !originalStart || Date.parse(bound) <= Date.parse(originalStart)) return latest;
    return !latest || Date.parse(bound) > Date.parse(latest) ? bound : latest;
  }, undefined);
  const savedLocks = new Set(snapshot.planning_rules?.constraints?.filter(row => row.preserve ||
    (row.fixed_start && row.fixed_end && row.room_id)).map(row => row.activity_id) ?? []);
  const showCompare = hasPlans && plansScreen;
  const guide = terminal ? incidentGuides.closed : showCompare ? incidentGuides.compare :
    generationReady ? (hasPlans ? incidentGuides.plansReady : incidentGuides.confirmed) :
    !incident.interpretation || stale ? incidentGuides.analyze : incidentGuides.facts;
  const reviewedRequirements = [...active.filter(row => preserve.includes(row.id) || row.locked || savedLocks.has(row.id))
    .map(row => `Keep ${row.title} at its current time and room.`), ...summarizePlanningRules(rules, event.timezone,
    id => active.find(row => row.id === id)?.title ?? "Missing activity",
    id => snapshot.resources.find(row => row.id === id)?.name ?? "Missing room")];

  function updateDependency(index: number, patch: Partial<PlanningRules["dependencies"][number]>) {
    setRules(current => ({ ...current, dependencies: current.dependencies.map((row, i) => i === index ? { ...row, ...patch } : row) }));
  }

  async function refresh(updated?: Incident, generated?: typeof plans.data) {
    const queryKey = ["incident", incident.id, event.id];
    const plansKey = ["proposals", incident.id];
    // The generation response already contains the validated alternatives.
    if (generated) queryClient.setQueryData(plansKey, generated);
    if (updated) queryClient.setQueryData(queryKey, updated);
    else await queryClient.invalidateQueries({ queryKey });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["incidents", event.id] }),
      ...(generated ? [] : [queryClient.invalidateQueries({ queryKey: plansKey })]),
    ]);
  }

  async function action(label: string, task: () => Promise<void>) {
    if (pending) return;
    setError(null); setPending(label);
    try { await task(); } catch (caught) { setError(caught); } finally { setPending(undefined); }
  }

  function analyze(text?: string) {
    void action("analyze", async () => {
      try {
        const result = await api.analyzeIncident(incident.id, text?.trim());
        if (text) setClarification("");
        await refresh(result.incident);
        if (result.incident.status === "REVIEW_REQUIRED") toast.success("Analysis ready to review");
        if (plansScreen) navigate(incidentPath);
      } catch (caught) {
        await refresh();
        throw caught;
      }
    });
  }

  function confirm(form: FormEvent) {
    form.preventDefault();
    void action("confirm", async () => {
      const facts: IncidentFacts = {
        type, activity_id: activity || null, delay_minutes: type === "SPEAKER_DELAY" && delay !== "" ? Number(delay) : null,
        preserve_activity_ids: preserve, clarification_questions: [],
        planning_rules: rules, unsupported_requirements: initial.unsupported_requirements ?? [],
        unavailability: type.endsWith("_UNAVAILABLE") ? { resource_id: resource,
          starts_at: timezoneISO(from, event.timezone), ends_at: timezoneISO(until, event.timezone),
          unavailable_quantity: type === "EQUIPMENT_UNAVAILABLE" ? Number(quantity || 1) : null,
          unit_numbers: type === "EQUIPMENT_UNAVAILABLE" && unitNumbers.trim()
            ? unitNumbers.split(",").map(value => Number(value.trim())) : [],
        } : null,
      };
      await refresh(await api.confirmIncident(incident.id, event.version, facts)); toast.success("Incident facts confirmed");
    });
  }

  function generate() {
    void action("generate", async () => {
      const result = await api.generate(incident.id);
      await refresh(result.incident, result.proposals);
      if (result.proposals.length) navigate(`${incidentPath}/plans`);
    });
  }

  function apply(proposal: Proposal) {
    void action("approve", async () => {
      const response = await api.approveProposal(proposal.id, proposal.base_version);
      await Promise.all([refetch(), refresh(), queryClient.invalidateQueries({ queryKey: ["history", event.id] })]);
      toast.success("Recovery plan applied", { action: { label: "View audit", onClick: () => navigate(`/events/${event.id}/history?audit=${response.audit_id}`) } });
      navigate(`/events/${event.id}/schedule`);
    });
  }

  const report = <><time className="workspace-inline-meta" dateTime={incident.created_at}><Clock size={14} aria-hidden />{formatDate(incident.created_at, event.timezone)} · {formatTime(incident.created_at, event.timezone)}</time>
    <p className="whitespace-pre-wrap" dir="auto">{incident.raw_text}</p></>;
  const retryLabel = refreshPlans ? "Plans need refresh" : incidentStatusLabel(incident);
  return <>
    <div className="mb-1"><Link className="text-link workspace-heading-link" to={root}>All incidents</Link></div>
    <WorkspaceBanner title={showCompare ? "Compare recovery plans" : "Review incident"} guide={guide} icon={AlertTriangle} tone="amber"
      action={retryLabel ? <Badge tone="warning">{retryLabel}</Badge> : <StatusBadge status={incident.status} />} />
    <div className="workspace-steps"><Stepper steps={incidentSteps} current={approve ? 3 : showCompare ? 2 : 1} /></div>
    {stale && !terminal && <p className="inline-error mt-4" role="alert">{incident.analysis_needs_review ? "Analyze this report again using the updated review rules." : "The event version changed. Analyze again before generating or approving a plan."}</p>}
    {refreshPlans && !stale && !terminal && <p className="workspace-context-note" role="status">These recovery plans are no longer available. Find new plans using the confirmed facts below.</p>}
    {!showCompare && <section className="surface-card section-pad workspace-incident-report">
      <WorkspaceSectionTitle title="Original report" icon={FileText} />
      {incident.raw_text.length > 230 ? <>
        <p dir="auto">{incidentTitle(incident, snapshot)}</p>
        <ReviewDisclosure title="Read full report">{report}</ReviewDisclosure>
      </> : report}
    </section>}
    {!approve && <Failure error={error} />}
    {incident.error_message && !error && <p className={`${["NEEDS_CLARIFICATION", "NO_FEASIBLE_SOLUTION"].includes(incident.status) ? "soft-card p-3" : "inline-error"} mt-4`} role="status">{incident.error_message}</p>}
    {showCompare ? <section className="compare-grid recovery-comparison">
      <div className="recovery-options" role="group" aria-label="Recovery options">
        {plans.isLoading && <p role="status">Loading verified plans…</p>}
        {plans.isError && <ErrorState title="Plans unavailable" message={plans.error.message} onRetry={() => plans.refetch()} />}
        {!plans.isLoading && !plans.isError && !availablePlans?.length && <EmptyState title="No plans available" message="Review the latest interpretation and try generation again." />}
        {availablePlans?.map((proposal, index) => <button key={proposal.id} className="mode-card recovery-choice" aria-pressed={current?.id === proposal.id} onClick={() => setSelected(proposal.id)}>
          <span className="page-icon"><Layers3 size={20} /></span><span><strong>{proposal.title}</strong><small>{proposal.impact.changed_activities} changed · {proposal.impact.absolute_shift_minutes ?? proposal.impact.total_delay_minutes} min total shift</small>
          {index === 0 && incident.status === "OPTIONS_READY" && <Badge tone="verified">Recommended</Badge>}</span></button>)}
      </div>
      {current && <section className="surface-card section-pad review-content"><WorkspaceSectionTitle title={current.title} icon={Layers3} /><ProposalDetail snapshot={snapshot} proposal={current} />
        <ReviewDisclosure title="Original report">{report}</ReviewDisclosure>
        <div className="form-actions"><Link className="text-link" to={incidentPath}>View incident facts</Link>
          {!terminal && !stale && <Button variant="secondary" hint="Dismiss this option and keep the current schedule." disabled={Boolean(pending)} onClick={() => void action("reject", async () => {
            await api.rejectProposal(current.id); await refresh(); toast.success("Recovery option rejected");
          })}>Reject this option</Button>}
          {!terminal && <Button hint="Open a final review of the changes before applying them." disabled={stale || current.base_version !== event.version} onClick={() => { setError(null); setApprove(true); }}>Review and approve</Button>}</div>
      </section>}
    </section> : <section className="surface-card section-pad grid gap-5 mt-5">
      <AIToolHeader title="Incident interpretation" description={guide.intro} />
      {initial.clarification_questions?.length ? <div className="soft-card p-3"><h3 className="font-semibold">Details to confirm</h3><ul className="review-points">{initial.clarification_questions.map(text => <li key={text} dir="auto" lang={/\p{Script=Hebrew}/u.test(text) ? "he" : "en"}>{text}</li>)}</ul></div> : null}
      {incident.interpretation && !stale && <>
        <ValidatedForm onSubmit={confirm} className="grid gap-4">
          <fieldset className="field-grid" disabled={terminal || Boolean(pending) || Boolean(generationReady)}>
            <label><span className="field-label">Incident type</span><select className="field-select" value={type} onChange={e => { setType(e.target.value); setResource(""); }}>{types.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label><span className="field-label">Affected activity</span><select className="field-select" required={type === "SPEAKER_DELAY"} value={activity} onChange={e => setActivity(e.target.value)}><option value="">Select activity</option>{active.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
            {type === "SPEAKER_DELAY" && <div data-field>
              <label htmlFor="incident-delay" className="field-label">Delay in minutes{arrivalBound ? " (optional)" : ""}</label>
              <input id="incident-delay" className="field-input" type="number" required={!arrivalBound} min={1} max={1440}
                value={delay} onChange={e => setDelay(e.target.value)} aria-describedby={arrivalBound ? "incident-arrival-bound" : undefined} />
              {arrivalBound && <p id="incident-arrival-bound" className="field-hint">Earliest start {formatDate(arrivalBound, event.timezone)} · {formatTime(arrivalBound, event.timezone)}</p>}
            </div>}
            {type.endsWith("_UNAVAILABLE") && <>
              <label className="field-wide"><span className="field-label">Unavailable resource</span><select className="field-select" required value={resource} onChange={e => { setResource(e.target.value); setQuantity(""); setUnitNumbers(""); }}><option value="">Select resource</option>{snapshot.resources.filter(row => row.is_active && row.kind === type.split("_")[0]).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
              {type === "EQUIPMENT_UNAVAILABLE" && affectedResource && <label><span className="field-label">Unavailable units</span>
                <input className="field-input" type="number" required min={1} max={affectedResource.quantity} value={quantity || (affectedResource.quantity === 1 ? "1" : "")} onChange={e => setQuantity(e.target.value)} />
                <span className="field-hint">{affectedResource.quantity} {affectedResource.quantity === 1 ? "unit" : "units"} in inventory</span>
              </label>}
              {type === "EQUIPMENT_UNAVAILABLE" && affectedResource && affectedResource.quantity > 1 && <label>
                <span className="field-label">Equipment unit numbers (optional)</span>
                <input className="field-input" value={unitNumbers} pattern="[0-9]+( *, *[0-9]+)*"
                  onChange={e => setUnitNumbers(e.target.value)} placeholder="1, 2" />
                <span className="field-hint">Use the same number for repeat reports about the same unit.</span>
              </label>}
              <DateTimeField label="Unavailable from" includeTime required value={from} onChange={setFrom} />
              <DateTimeField label="Unavailable until" includeTime required value={until} onChange={setUntil} />
              {!initial.unavailability && initial.reported_unavailability && <p className="field-wide field-hint">
                {[initial.reported_unavailability.starts_at && `Reported start ${initial.reported_unavailability.starts_at}`, initial.reported_unavailability.ends_at && `Reported end ${initial.reported_unavailability.ends_at}`].filter(Boolean).join(" · ")}
              </p>}
            </>}
            <fieldset className="field-wide edit-row"><legend>Keep activities fixed</legend>
              {active.map(row => <label className="check-line" key={row.id}><input type="checkbox" checked={row.locked || savedLocks.has(row.id) || preserve.includes(row.id)} disabled={row.locked || savedLocks.has(row.id)}
                onChange={e => setPreserve(ids => e.target.checked ? [...ids, row.id] : ids.filter(id => id !== row.id))} />{row.title}{(row.locked || savedLocks.has(row.id)) && " (saved lock)"}</label>)}
            </fieldset>
            {active.length > 1 && <fieldset className="field-wide edit-row">
              <legend>Required gaps between activities</legend>
              {rules.dependencies.map((row, index) => <div className="field-grid" key={index}>
                <label><span className="field-label">Finishes first</span><select className="field-select" value={row.predecessor_id} required
                  onChange={e => updateDependency(index, { predecessor_id: e.target.value })}><option value="">Select activity</option>{active.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
                <label><span className="field-label">Starts after</span><select className="field-select" value={row.successor_id} required
                  onChange={e => updateDependency(index, { successor_id: e.target.value })}><option value="">Select activity</option>{active.filter(item => item.id !== row.predecessor_id).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
                <label><span className="field-label">Minimum gap in minutes</span><input className="field-input" type="number" min={0} max={1440} required value={row.minimum_gap_minutes}
                  onChange={e => updateDependency(index, { minimum_gap_minutes: e.target.valueAsNumber })} /></label>
                <div className="self-end"><Button type="button" variant="ghost" onClick={() => setRules(current => ({ ...current, dependencies: current.dependencies.filter((_, i) => index !== i) }))}>Remove gap</Button></div>
              </div>)}
              <Button type="button" variant="secondary" onClick={() => setRules(current => ({ ...current, dependencies: [...current.dependencies, { predecessor_id: "", successor_id: "", minimum_gap_minutes: 0 }] }))}>Add required gap</Button>
            </fieldset>}
            {reviewedRequirements.length > 0 && <section className="field-wide workspace-context-note">
              <h3 className="font-semibold">Reviewed scheduling requirements</h3>
              <ul className="list-disc ps-5">{reviewedRequirements.map((line, index) => <li key={index}>{line}</li>)}</ul>
            </section>}
          </fieldset>
          {!terminal && !generationReady && <div><Button type="submit" hint="Save the reviewed facts so you can search for recovery plans." loading={pending === "confirm"} disabled={Boolean(pending) || type === "UNKNOWN" || Boolean(initial.unsupported_requirements?.length)}>Confirm facts</Button></div>}
        </ValidatedForm>
      </>}
      {!terminal && <div className="grid gap-4">
        {((initial.clarification_questions?.length ?? 0) > 0 || incident.status === "FAILED") && !generationReady && !hasPlans && <ValidatedForm onSubmit={form => { form.preventDefault(); analyze(clarification); }} className="grid gap-3">
          <div data-field><label htmlFor="incident-clarification" className="field-label">{incident.status === "FAILED" ? "Add or correct details" : "Clarification answers"}</label>
            <textarea id="incident-clarification" className="field-textarea" rows={2} dir="auto" value={clarification} onChange={e => setClarification(e.target.value)} required minLength={3} maxLength={5000} aria-describedby="clarification-hint" />
            <p id="clarification-hint" className="field-hint">Hebrew or English</p>
          </div>
          <div><Button type="submit" variant="secondary" hint="Use your answers to update this incident’s interpretation." disabled={Boolean(pending) || clarification.trim().length < 3} loading={pending === "analyze"}>Analyze with updated details</Button></div>
        </ValidatedForm>}
        <div className="flex flex-wrap gap-3">
          {(!incident.interpretation || stale || (incident.status === "FAILED" && !generationReady)) && <Button className="ai-button" hint="Identify the disruption, affected resources and timing for your review." loading={pending === "analyze"} disabled={Boolean(pending)} onClick={() => analyze()}><Sparkles size={17} />{incident.status === "FAILED" ? "Retry analysis" : "Analyze report"}</Button>}
          {generationReady && !hasPlans && <Button className="ai-button" hint="Search for up to three verified options using the confirmed facts." loading={pending === "generate"} disabled={Boolean(pending)} onClick={generate}><Sparkles size={17} />Find recovery plans</Button>}
          {generationReady && <Button variant="ghost" disabled={Boolean(pending)} onClick={() => setEditingFacts(true)}>Review facts again</Button>}
          {hasPlans && <Link className="action-link" to={`${incidentPath}/plans`}>View plans</Link>}
          <Button variant="ghost" hint="Review cancellation. Closing the report keeps the current schedule." disabled={Boolean(pending)} onClick={() => setCancel(true)}>Cancel incident</Button>
        </div>
      </div>}
      {terminal && hasPlans && <Link className="text-link" to={`${incidentPath}/plans`}>{incident.status === "RESOLVED" ? "View approved plan" : "View plans"}</Link>}
    </section>}
    <Dialog open={approve && Boolean(current)} onOpenChange={open => !pending && setApprove(open)} title="Confirm schedule changes"
      description="Apply only the verified changes shown below to the event. Approval records a new plan version in History.">
      {current && <><ProposalDetail snapshot={snapshot} proposal={current} /><Failure error={error} />
        <div className="form-actions mt-4"><Button variant="secondary" disabled={Boolean(pending)} onClick={() => setApprove(false)}>Back</Button>
          <Button hint="Apply this plan to the event and record the decision in History." loading={pending === "approve"} disabled={current.base_version !== event.version} onClick={() => apply(current)}>Approve changes</Button></div></>}
    </Dialog>
    <Dialog open={cancel} onOpenChange={open => !pending && setCancel(open)} title="Cancel incident?" description="This closes the incident and keeps the current schedule.">
      <Failure error={error} />
      <div className="form-actions"><Button variant="secondary" onClick={() => setCancel(false)}>Keep incident</Button>
        <Button variant="danger" loading={pending === "cancel"} onClick={() => void action("cancel", async () => {
          await refresh(await api.cancelIncident(incident.id)); toast.success("Incident cancelled"); navigate(root);
        })}>Cancel incident</Button></div>
    </Dialog>
  </>;
}
