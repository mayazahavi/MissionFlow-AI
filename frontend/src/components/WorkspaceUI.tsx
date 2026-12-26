import { Activity, ArrowRightLeft, Blocks, CalendarDays, Check, ChevronDown, ChevronRight, Clock, Gauge, MapPin, Sparkles } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { useAuth } from "../features/auth/AuthContext";
import { PageGuide, type Guide } from "../features/guidance/Guide";
import { api, ApiError } from "../lib/api";
import { eventCover } from "../lib/eventCover";
import type { ChangeDiff, EventSnapshot, Proposal, ValidationResult } from "../lib/types";
import { formatDate, formatTime } from "../lib/utils";
import { Badge } from "./ui/Badge";
import { ActionHint } from "./ui/ActionHint";
import { Button } from "./ui/Button";
import { ComparisonTimeline } from "./ComparisonTimeline";
import "./workspace-banner.css";

export function WorkspaceBanner({ title, icon: Icon, action, metadata, cover, tone = "teal", guide }: {
  title: string; icon: LucideIcon; action?: ReactNode; metadata?: ReactNode; cover?: string; tone?: "teal" | "blue" | "violet" | "amber" | "neutral";
  guide: Guide;
}) {
  return <div className={cover ? "workspace-banner workspace-banner-with-cover" : "workspace-banner"} data-tone={tone}>
    <PageGuide guide={guide} />
    {cover && <figure className="workspace-banner-cover">
      <img src={cover} alt="" />
      <figcaption>Illustrative cover</figcaption>
    </figure>}
    <div className="page-heading">
      <div className="page-title-group">
        <span className="page-icon"><Icon size={22} aria-hidden /></span>
        <div className="min-w-0"><h1 dir="auto">{title}</h1>{metadata && <div className="workspace-banner-meta">{metadata}</div>}</div>
      </div>
      {action && <div className="page-actions">{action}</div>}
    </div>
  </div>;
}

export function WorkspaceSectionTitle({ title, icon: Icon, action, id }: { title: string; icon: LucideIcon; action?: ReactNode; id?: string }) {
  return <header className="workspace-section-title">
    <div><span className="workspace-section-icon"><Icon size={17} aria-hidden /></span><h2 className="panel-heading" id={id}>{title}</h2></div>
    {action}
  </header>;
}

export function WorkflowEventContext({ snapshot }: { snapshot: EventSnapshot }) {
  const { event, activities, resources } = snapshot;
  return <aside className="surface-card workflow-event-context" aria-label="Event context">
    <figure><img src={eventCover(event)} alt="" /><figcaption>Illustrative cover</figcaption></figure>
    <div className="workflow-context-body">
      <h2 dir="auto">{event.name}</h2>
      <p><CalendarDays size={15} aria-hidden />{formatDate(event.starts_at, event.timezone)}</p>
      {event.venues[0] && <p><MapPin size={15} aria-hidden /><span dir="auto">{event.venues[0].name}</span></p>}
      <dl className="workflow-context-counts">
        <div><dt><CalendarDays size={15} aria-hidden />Activities</dt><dd>{activities.filter(activity => activity.status !== "CANCELLED").length}</dd></div>
        <div><dt><Blocks size={15} aria-hidden />Active resources</dt><dd>{resources.filter(resource => resource.is_active).length}</dd></div>
      </dl>
    </div>
  </aside>;
}

export function WorkspaceMetric({ label, value, icon: Icon, tone = "teal" }: {
  label: string; value: string | number; icon: LucideIcon; tone?: "teal" | "blue" | "amber" | "green";
}) {
  return <div className="workspace-metric-content" data-tone={tone}>
    <span className="workspace-metric-icon"><Icon size={21} aria-hidden /></span>
    <div><strong>{value}</strong><span>{label}</span></div>
  </div>;
}

export function ReviewMetric({ label, value, icon: Icon = Activity, tone = "teal", hint }: {
  label: string; value: number | string; icon?: LucideIcon; tone?: "teal" | "blue" | "violet" | "amber" | "neutral";
  hint?: string;
}) {
  const metric = <div data-tone={tone} className={hint ? "metric-hint" : undefined} tabIndex={hint ? 0 : undefined}>
    <dt><Icon size={15} aria-hidden />{label}</dt><dd>{value}</dd>
  </div>;
  return hint ? <ActionHint text={hint}>{metric}</ActionHint> : metric;
}

export const disruptionHint = "A lower score means less disruption. The score weighs timing changes, activity priorities, room moves and resource reassignments.";

export function AIToolHeader({ title, description }: { title: string; description?: string }) {
  return <div className="ai-tool-heading">
    <span className="ai-tool-icon"><Sparkles size={20} aria-hidden /></span>
    <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
  </div>;
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return <ol className="stepper" aria-label="Progress">{steps.map((step, index) =>
    <li key={step} aria-current={index === current ? "step" : undefined} data-done={index < current}>
      <span>{index < current ? <Check size={15} aria-label="Done" /> : index + 1}</span>{step}
    </li>)}</ol>;
}

export function Failure({ error }: { error: unknown }) {
  if (!error) return null;
  const detail = error instanceof ApiError ? error.validation?.detail : null;
  return <div className="inline-error" role="alert">
    <p>{error instanceof Error ? error.message : String(error)}</p>
    {error instanceof ApiError && error.code?.startsWith("AI_") && detail && typeof detail === "object" && !Array.isArray(detail) && detail.request_id &&
      <p className="text-xs break-all">Request ID {detail.request_id}</p>}
    {detail && typeof detail === "object" && !Array.isArray(detail) && detail.validation?.violations.map((violation, i) =>
      <p key={i}>{violation.message}</p>)}
  </div>;
}

export function PendingCreation({ busy, error, onRetry }: { busy: boolean; error: unknown; onRetry: () => void }) {
  return <section className="surface-card section-pad narrow-form grid gap-3" aria-labelledby="pending-creation-title">
    <h2 className="panel-heading" id="pending-creation-title">Previous save needs confirmation</h2>
    <p>Retry the same request to recover its result or complete the save.</p>
    <Failure error={error} />
    <div><Button loading={busy} onClick={onRetry}>Retry previous save</Button></div>
  </section>;
}

export function DiagnosticList({ result, snapshot, onActivity }: {
  result: ValidationResult; snapshot: EventSnapshot; onActivity?: (id: string) => void;
}) {
  return result.violations.length ? <ul className="diagnostics">{result.violations.map((item, i) =>
    <li key={i}>
      <Badge tone="conflict">Review</Badge>
      <div><strong>{item.message}</strong>
        {item.interval_start && <p>{formatDate(item.interval_start, snapshot.event.timezone)} · {formatTime(item.interval_start, snapshot.event.timezone)}{item.interval_end && `–${formatTime(item.interval_end, snapshot.event.timezone)}`}</p>}
        <div className="flex flex-wrap gap-2">{item.activity_ids.map(id => {
          const title = snapshot.activities.find(row => row.id === id)?.title ?? "Former activity";
          return onActivity ? <button type="button" className="text-link" key={id} onClick={() => onActivity(id)}>{title}</button> :
            <Link className="text-link" key={id} to={`/events/${snapshot.event.id}/schedule?activity=${id}`}>{title}</Link>;
        })}
        {item.resource_ids.map(id => <Link className="text-link" key={id} to={`/events/${snapshot.event.id}/resources?resource=${id}`}>{snapshot.resources.find(row => row.id === id)?.name ?? "Former resource"}</Link>)}</div>
      </div>
    </li>)}</ul> : <Badge tone="verified">No constraint violations</Badge>;
}

function displayField(value: unknown, field: string, snapshot: EventSnapshot): ReactNode {
  if (value == null || value === "") return "Unassigned";
  if (typeof value === "string" && (field === "starts_at" || field === "ends_at"))
    return `${formatDate(value, snapshot.event.timezone)} · ${formatTime(value, snapshot.event.timezone)}`;
  if (typeof value === "string" && field === "room_id") return snapshot.resources.find(item => item.id === value)?.name ?? "Former room";
  if (Array.isArray(value) && field === "assignment_resource_ids")
    return value.map(id => snapshot.resources.find(item => item.id === id)?.name ?? "Former resource").join(", ") || "None";
  if (Array.isArray(value) && field === "assignments") return value.map(row =>
    `${snapshot.resources.find(item => item.id === row.resource_id)?.name ?? "Former resource"} × ${row.units}${row.role ? ` (${row.role})` : ""}`).join(", ") || "None";
  if (Array.isArray(value)) return <ul className="diff-value-list">{value.map((item, index) => <li key={index}>{displayField(item, field, snapshot)}</li>)}</ul>;
  if (typeof value === "object") return <dl className="diff-value-record">{Object.entries(value).map(([key, item]) => <div key={key}>
    <dt>{key.replaceAll("_", " ")}</dt><dd>{displayField(item, key, snapshot)}</dd>
  </div>)}</dl>;
  return String(value);
}

export function DiffTable({ diff, snapshot }: { diff: ChangeDiff[]; snapshot: EventSnapshot }) {
  const labels: Record<string, string> = {
    starts_at: "Start time", ends_at: "End time", room_id: "Room",
    assignment_resource_ids: "Assignments", assignments: "Assignments",
  };
  if (!diff.length) return <p className="muted">No timetable changes in this result.</p>;
  return <div className="table-scroll review-diff-table"><table className="data-table">
    <thead><tr><th scope="col">Change</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
    <tbody>{diff.flatMap((change, index) => Object.entries(change.fields ?? { record: { before: change.before, after: change.after } })
      .map(([key, value]) => <tr key={`${index}-${key}`}><th scope="row">{change.activity_title && <strong>{change.activity_title}<br /></strong>}{labels[key] ?? key.replaceAll("_", " ")}</th>
        <td><div className="review-diff-value" data-side="before">{displayField(value.before, key, snapshot)}</div></td><td><div className="review-diff-value" data-side="after">{displayField(value.after, key, snapshot)}</div></td></tr>))}</tbody>
  </table></div>;
}

export function ReviewDisclosure({ title, children, preview }: { title: string; children: ReactNode; preview?: ReactNode }) {
  return <details className="review-disclosure" data-preview={Boolean(preview)}>
    <summary><span className="review-disclosure-title"><span>{title}</span>{preview && <span className="review-disclosure-preview">{preview}</span>}</span><ChevronDown size={16} aria-hidden /></summary>
    <div>{children}</div>
  </details>;
}

export function ReviewExplanation({ summary, tradeoffs, language }: {
  summary: string; tradeoffs?: string[]; language?: "en" | "he";
}) {
  const points = tradeoffs?.filter(point => point.trim());
  return <section className="review-explanation">
    <div className="review-explanation-heading"><span className="ai-tool-icon"><Sparkles size={18} aria-hidden /></span><h3>AI explanation</h3></div>
    <div className="review-explanation-copy"><p dir="auto" lang={language}>{summary}</p>
      {Boolean(points?.length) && <details><summary className="text-link">Trade-offs<ChevronDown size={15} aria-hidden /></summary>
        <ul className="review-points">{points?.map(text => <li key={text} dir="auto" lang={language}>{text}</li>)}</ul></details>}
    </div>
  </section>;
}

export function ProposalDetail({ proposal, snapshot }: { proposal: Proposal; snapshot: EventSnapshot }) {
  return <ProposalBody key={proposal.id} proposal={proposal} snapshot={snapshot} />;
}

function ProposalBody({ proposal, snapshot }: { proposal: Proposal; snapshot: EventSnapshot }) {
  const canManage = useAuth().user?.role === "MANAGER";
  const [narration, setNarration] = useState<Proposal>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const current = narration ?? proposal;
  const canRetry = canManage && current.status === "VALIDATED" && current.base_version === snapshot.event.version &&
    snapshot.event.status !== "COMPLETED" && snapshot.event.status !== "ARCHIVED";

  async function retry() {
    setBusy(true);
    setError(null);
    try { setNarration(await api.explainProposal(proposal.id)); }
    catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  const diff = proposal.impact.diff ?? [];
  const { impact, agent_metadata: metadata } = proposal;
  const verified = proposal.validation.feasible && proposal.base_version === snapshot.event.version;
  return <div className="review-content">
    <div className="workspace-review-meta">
      {proposal.status === "APPROVED" ? <Badge tone="verified">Applied</Badge> :
        proposal.status === "REJECTED" ? <Badge>Rejected</Badge> :
        <Badge tone={verified ? "verified" : "warning"}>{verified ? "Constraints verified" : "Verification required"}</Badge>}
      <Badge>Version {proposal.base_version}</Badge>
    </div>
      <dl className="review-metrics" aria-label="Proposal impact">
        <ReviewMetric label={impact.activities_scheduled === impact.changed_activities && impact.activities_scheduled ? "Newly scheduled activities" : "Activities in this proposal"} value={impact.changed_activities} icon={CalendarDays} />
        <ReviewMetric label="Minutes of delay" value={impact.total_delay_minutes} icon={Clock} tone="amber" />
        <ReviewMetric label="Total shift in minutes" value={impact.absolute_shift_minutes ?? impact.total_delay_minutes} icon={ArrowRightLeft} tone="blue" />
        <ReviewMetric label="Disruption score" value={proposal.score} icon={Gauge} tone="violet" hint={disruptionHint} />
      </dl>
      <ComparisonTimeline snapshot={snapshot} diff={diff} windows={metadata.outage ? [{
        ...metadata.outage, hypothetical: false,
        label: metadata.outage.unavailable_quantity
          ? `${metadata.outage.unavailable_quantity} ${metadata.outage.unavailable_quantity === 1 ? "unit" : "units"} unavailable`
          : "Reported outage",
      }] : []} />
      {metadata.decision_summary && <div className="review-decision-summary"><Check size={17} aria-hidden /><p dir="auto">{metadata.decision_summary}</p></div>}
      {Boolean(Object.keys(metadata.advisory_errors ?? {}).length) && <p className="field-hint">
        The AI provider could not supply {Object.keys(metadata.advisory_errors ?? {}).join(" or ").toLowerCase()}. The solver verified this proposal against the reviewed constraints.
      </p>}
      {Boolean(metadata.computed_tradeoffs?.length) && <ReviewDisclosure title="Trade-offs against the recommended plan">
        <ul className="review-points">{metadata.computed_tradeoffs?.map(line => <li key={line}>{line}</li>)}</ul>
      </ReviewDisclosure>}
    {current.explanation ? <ReviewExplanation summary={current.explanation} tradeoffs={current.agent_metadata.tradeoffs}
      language={current.agent_metadata.response_preference?.language} /> :
      <div><p className="inline-error">The AI explanation is unavailable. You can still review the verified changes.</p>
        {canRetry && <Button type="button" variant="secondary" loading={busy} onClick={retry}>Retry AI explanation</Button>}
        <Failure error={error} />
      </div>}
    <ReviewDisclosure title="Impact and scheduling rules">
        <p className="field-hint">The disruption score combines changed activities, time shifts weighted by priority, room moves and assignment changes. Lower scores are preferred.</p>
      <dl className="review-impact">
        {Boolean(impact.activities_scheduled && impact.activities_scheduled !== impact.changed_activities) && <div><dt>Newly scheduled activities</dt><dd>{impact.activities_scheduled}</dd></div>}
          <div><dt>Minutes earlier</dt><dd>{impact.total_advance_minutes ?? 0}</dd></div>
        {Boolean(impact.room_assignments) && <div><dt>Room assignments</dt><dd>{impact.room_assignments}</dd></div>}
          <div><dt>Room changes</dt><dd>{impact.room_moves ?? 0}</dd></div>
        <div><dt>Staff changes</dt><dd>{impact.staff_reassignments}</dd></div>
          <div><dt>Equipment changes</dt><dd>{impact.equipment_reassignments ?? 0}</dd></div>
      </dl>
      {Boolean(metadata.reviewed_requirements?.length) && <div><h3 className="font-semibold">Required scheduling rules</h3><ul className="review-points">{metadata.reviewed_requirements?.map(requirement => <li key={requirement}>{requirement}</li>)}</ul></div>}
      {Boolean(metadata.protected_activities?.length) && <p><strong>Stays fixed</strong> · {metadata.protected_activities?.join(", ")}</p>}
    </ReviewDisclosure>
    {diff.length > 0 && <ReviewDisclosure title="Change details"><DiffTable snapshot={snapshot} diff={diff} /></ReviewDisclosure>}
  </div>;
}

export function Crumb({ children }: { children: ReactNode }) {
  return <span className="flex min-w-0 items-center gap-2"><ChevronRight className="size-3 shrink-0" aria-hidden />{children}</span>;
}
