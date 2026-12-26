import { DateTimeField } from "../components/DateTimeField";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowRightLeft, CalendarDays, Check, Clock, Gauge, GitBranch, History, Layers, Pencil, Plus, Trash2, UserRound } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { EmptyState, ErrorState, LoadingState } from "../components/Feedback";
import { AuditChanges } from "../components/AuditChanges";
import { ReviewDisclosure, ReviewMetric, WorkspaceBanner, disruptionHint } from "../components/WorkspaceUI";
import { Dialog } from "../components/ui/Dialog";
import { useWorkspace } from "../features/events/WorkspaceContext";
import { history } from "../features/guidance/guides";
import { api } from "../lib/api";
import { auditAction, auditLabel, auditSubject } from "../lib/auditDisplay";
import { incidentTitle } from "../lib/incidentDisplay";
import { formatDate, formatTime, localInput } from "../lib/utils";

const origins: Record<string, string> = { manual: "Manual edit", manager_approval: "Manager-approved proposal", settings: "Event settings", activation: "Activation" };

export function HistoryPage() {
  const { snapshot } = useWorkspace();
  const event = snapshot.event;
  const root = `/events/${event.id}`;
  const [params, setParams] = useSearchParams();
  const [origin, setOrigin] = useState("");
  const [date, setDate] = useState("");
  const [incident, setIncident] = useState(params.get("incident") ?? "");
  const selectedTrigger = useRef<HTMLButtonElement | null>(null);
  const query = useQuery({ queryKey: ["history", event.id], queryFn: () => api.history(event.id) });
  const rows = query.data ?? [];
  const visible = rows.filter(row => (!origin || row.origin === origin) &&
    (!date || localInput(row.created_at, event.timezone).startsWith(date)) && (!incident || row.incident_id === incident));
  const selected = rows.find(row => row.id === params.get("audit"));
  const decision = selected?.diff.find(row => row.decision)?.decision;
  const incidentIds = [...new Set(rows.flatMap(row => row.incident_id ? [row.incident_id] : []))];
  const incidents = useQuery({ queryKey: ["incidents", event.id], queryFn: () => api.incidents(event.id), enabled: incidentIds.length > 0 });

  function showAudit(id?: string) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (id) next.set("audit", id);
      else next.delete("audit");
      return next;
    });
  }

  return <>
    <WorkspaceBanner title="History" icon={History} tone="violet" guide={history} />
    <div className="workspace-filter-panel filter-grid mb-4">
      <label><span className="field-label">Origin</span><select className="field-select" value={origin} onChange={e => setOrigin(e.target.value)}><option value="">All origins</option>{Object.entries(origins).map(([id,label]) => <option value={id} key={id}>{label}</option>)}</select></label>
      <DateTimeField label="Date" value={date} onChange={setDate} />
      <label><span className="field-label">Incident</span><select className="field-select" value={incident} onChange={e => setIncident(e.target.value)}><option value="">All incidents</option>{incidentIds.map((id, index) => {
        const entry = incidents.data?.find(row => row.id === id);
        return <option value={id} key={id}>{entry ? incidentTitle(entry, snapshot) : `Incident ${index + 1}`}</option>;
      })}</select></label>
    </div>
    {query.isLoading ? <LoadingState label="Loading audit history" /> : query.isError ? <ErrorState message={query.error.message} onRetry={() => query.refetch()} /> :
      !visible.length ? <EmptyState title={rows.length ? "No matching changes" : "No changes recorded"} message="Event updates and approvals will appear here." /> :
        <ol className="workspace-history" aria-label="Audit history">{visible.map(row => {
          const subject = auditSubject(row);
          const Icon = row.action.endsWith("_CREATED") ? Plus : row.action.endsWith("_UPDATED") ? Pencil :
            row.action.endsWith("_DELETED") ? Trash2 : row.action === "PROPOSAL_APPROVED" ? Check : History;
          return <li key={row.id}>
          <button type="button" className="workspace-history-row" data-action={row.action.endsWith("_DELETED") ? "removed" : row.action === "PROPOSAL_APPROVED" ? "approved" : row.action.endsWith("_CREATED") ? "created" : "edited"} onClick={e => { selectedTrigger.current = e.currentTarget; showAudit(row.id); }}>
            <span className="workspace-record-icon"><Icon size={16} aria-hidden /></span>
            <span className="workspace-history-main"><strong>{auditAction(row)}</strong>
              {subject && <span className="workspace-history-subject" dir="auto">{subject}</span>}
            </span>
            <time className="workspace-history-meta workspace-inline-meta" dateTime={row.created_at}><Clock size={13} aria-hidden />{formatDate(row.created_at, event.timezone)} · {formatTime(row.created_at, event.timezone)}</time>
            <ArrowRight className="workspace-history-arrow" size={16} aria-hidden />
          </button>
        </li>;
        })}</ol>}
    <Dialog open={Boolean(selected)} onOpenChange={open => !open && showAudit()} title="Audit details" description={selected && auditAction(selected)} placement="side"
      onCloseAutoFocus={e => { if (selectedTrigger.current?.isConnected) { e.preventDefault(); selectedTrigger.current.focus({ preventScroll: true }); } }}>
      {selected && <div className="audit-detail">
        <dl className="audit-meta">
          <div><dt><UserRound size={15} aria-hidden />Changed by</dt><dd dir="auto">{selected.actor_name ?? "Former user"}</dd></div>
          <div><dt><Clock size={15} aria-hidden />Event-local time</dt><dd><time dateTime={selected.created_at}>{formatDate(selected.created_at, event.timezone)} · {formatTime(selected.created_at, event.timezone)}</time><small>{event.timezone}</small></dd></div>
          <div><dt><History size={15} aria-hidden />Origin</dt><dd>{origins[selected.origin] ?? auditLabel(selected.origin)}</dd></div>
          <div><dt><GitBranch size={15} aria-hidden />Event version</dt><dd className="audit-version"><span>{selected.old_version}</span><span className="sr-only"> to </span><ArrowRight size={15} aria-hidden /><span>{selected.new_version}</span></dd></div>
        </dl>
        {selected.incident_id && <Link className="text-link" to={`${root}/incidents/${selected.incident_id}`}>View incident</Link>}
        {decision && <section className="audit-decision">
          <h3><span className="workspace-record-icon"><Layers size={18} aria-hidden /></span><span dir="auto">{decision.title}</span></h3>
          <dl className="review-metrics">
            <ReviewMetric label="Activities changed" value={decision.impact.changed_activities} icon={CalendarDays} />
            <ReviewMetric label="Total shift (min)" value={decision.impact.absolute_shift_minutes ?? decision.impact.total_delay_minutes} icon={ArrowRightLeft} tone="blue" />
            <ReviewMetric label="Disruption score" value={decision.impact.disruption_score} icon={Gauge} tone="violet" hint={disruptionHint} />
          </dl>
          {decision.explanation && <p dir="auto">{decision.explanation}</p>}
        </section>}
        <AuditChanges snapshot={snapshot} diff={selected.diff.filter(row => !row.decision)} />
        {(selected.request_id || selected.proposal_id) && <ReviewDisclosure title="Audit references">
          <dl className="audit-meta">
            {selected.request_id && <div><dt>Request ID</dt><dd className="break-all">{selected.request_id}</dd></div>}
            {selected.proposal_id && <div><dt>Proposal ID</dt><dd className="break-all">{selected.proposal_id}</dd></div>}
          </dl>
        </ReviewDisclosure>}
      </div>}
    </Dialog>
  </>;
}
