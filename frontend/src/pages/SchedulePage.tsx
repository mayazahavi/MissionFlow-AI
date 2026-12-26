import { DateTimeField } from "../components/DateTimeField";
import { ValidatedForm } from "../components/ValidatedForm";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarRange, Check, Clock, List, Plus, Sparkles, ZoomIn } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { RoomTimeline, type TimedActivity } from "../components/RoomTimeline";
import { ActivityEditor } from "../components/ActivityEditor";
import { EmptyState } from "../components/Feedback";
import { StatusBadge } from "../components/StatusBadge";
import { AIToolHeader, DiagnosticList, Failure, ProposalDetail, ReviewDisclosure, WorkspaceBanner, WorkspaceSectionTitle } from "../components/WorkspaceUI";
import { Button } from "../components/ui/Button";
import { Dialog } from "../components/ui/Dialog";
import { useWorkspace } from "../features/events/WorkspaceContext";
import { GuideButton } from "../features/guidance/Guide";
import { schedule, planner as plannerGuide, preview as previewGuide, readOnly } from "../features/guidance/guides";
import { api } from "../lib/api";
import { summarizePlanningRules } from "../lib/planningRules";
import { scheduleIssues } from "../lib/scheduleIssues";
import { queryClient } from "../lib/query";
import type { PlanningRules, PlanResult, ResponsePreference } from "../lib/types";
import { formatDate, formatTime, localDayStart, localInput } from "../lib/utils";

export function SchedulePage() {
  const { snapshot, refetch, canManage } = useWorkspace();
  const { event, resources, activities } = snapshot;
  const [params, setParams] = useSearchParams();
  const selected = params.get("activity");
  const requestedResource = params.get("resource");
  const [room, setRoom] = useState("");
  const [staff, setStaff] = useState("");
  const [status, setStatus] = useState("");
  const [view, setView] = useState(() => window.matchMedia("(max-width: 540px)").matches ? "list" : "timeline");
  const [zoom, setZoom] = useState(1);
  const [day, setDay] = useState(() => localInput(event.starts_at, event.timezone).slice(0, 10));
  const [planner, setPlanner] = useState(false);
  const [preferences, setPreferences] = useState("");
  const [result, setResult] = useState<PlanResult>();
  const [responsePreference, setResponsePreference] = useState<ResponsePreference>();
  const [busy, setBusy] = useState(false);
  const generatingPreview = useRef(false);
  const [error, setError] = useState<unknown>();
  const [plannerError, setPlannerError] = useState<unknown>();
  const [showDiagnostics, setShowDiagnostics] = useState(!snapshot.validation.feasible);
  const [removal, setRemoval] = useState<{ lines: string[]; rules: PlanningRules; version: number }>();
  const readonly = !canManage || event.status === "ARCHIVED" || event.status === "COMPLETED";
  const savedPreviews = useQuery({
    queryKey: ["schedule-previews", event.id, event.version],
    queryFn: () => api.schedulePreviews(event.id), enabled: planner && !readonly,
  });
  const rooms = resources.filter(resource => resource.kind === "ROOM" && resource.is_active);
  const startDay = localInput(event.starts_at, event.timezone).slice(0, 10);
  const endDay = localInput(new Date(Date.parse(event.ends_at) - 1).toISOString(), event.timezone).slice(0, 10);
  const activeDay = day < startDay || day > endDay ? startDay : day;
  const [axisStart, axisEnd] = useMemo(() => {
    const nextDay = new Date(Date.parse(`${activeDay}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    return [
      Math.max(Date.parse(event.starts_at), localDayStart(activeDay, event.timezone)),
      Math.min(Date.parse(event.ends_at), localDayStart(nextDay, event.timezone)),
    ];
  }, [activeDay, event.timezone, event.starts_at, event.ends_at]);
  const dayOutages = resources.flatMap(resource => (resource.outages ?? []).flatMap(outage => {
    const start = Date.parse(outage.starts_at), end = Math.min(Date.parse(outage.ends_at), outage.restored_at ? Date.parse(outage.restored_at) : Infinity);
    return start < end && start < axisEnd && end > axisStart ? [{ resource, outage, end }] : [];
  }));
  const selectedItem = activities.find(item => item.id === selected);
  const proposal = result?.proposals[0];
  const preview = proposal ? activities.filter(activity => activity.status !== "CANCELLED")
    .map(activity => ({ ...activity, ...proposal.changes.find(change => change.activity_id === activity.id) }))
    .filter(activity => activity.starts_at && activity.ends_at && activity.room_id)
    .sort((a, b) => (a.starts_at ?? "").localeCompare(b.starts_at ?? "")) : [];
  const rules = snapshot.planning_rules;
  const emptyRules: PlanningRules = { dependencies: [], non_overlap: [], exclusive_activity_ids: [] };
  const changes = rules ? [
    ...rules.dependencies.map((row, i) => [{ ...emptyRules, dependencies: [row] }, { ...rules, dependencies: rules.dependencies.filter((_, j) => j !== i) }]),
    ...rules.non_overlap.map((row, i) => [{ ...emptyRules, non_overlap: [row] }, { ...rules, non_overlap: rules.non_overlap.filter((_, j) => j !== i) }]),
    ...rules.exclusive_activity_ids.map(id => [{ ...emptyRules, exclusive_activity_ids: [id] }, { ...rules, exclusive_activity_ids: rules.exclusive_activity_ids.filter(key => key !== id) }]),
    ...(rules.constraints ?? []).map((row, i) => [{ ...emptyRules, constraints: [row] }, { ...rules, constraints: rules.constraints?.filter((_, j) => j !== i) }]),
    ...(rules.preferences ?? []).map(note => [{ ...emptyRules, preferences: [note] }, { ...rules, preferences: rules.preferences?.filter(value => value !== note) }]),
    ...(rules.minimum_room_gap_minutes ? [[{ ...emptyRules, minimum_room_gap_minutes: rules.minimum_room_gap_minutes }, { ...rules, minimum_room_gap_minutes: 0 }]] : []),
  ].map(([current, updated]) => ({
    lines: summarizePlanningRules(current, event.timezone,
      id => activities.find(row => row.id === id)?.title ?? "Missing activity",
      id => rooms.find(row => row.id === id)?.name ?? "Missing room"),
    rules: updated, version: event.version,
  })).filter(row => row.lines.length) : [];

  const filtered = activities.filter(item =>
    (!room || room === item.room_id) && (!staff || item.assignments.some(a => a.resource_id === staff)) &&
    (!requestedResource || item.room_id === requestedResource || item.assignments.some(a => a.resource_id === requestedResource)) &&
    (!status ? item.status !== "CANCELLED" : item.status === status));
  const scheduled = filtered.filter((item): item is TimedActivity =>
    Boolean(item.starts_at && item.ends_at && item.room_id && Date.parse(item.ends_at) > axisStart && Date.parse(item.starts_at) < axisEnd),
  );
  const backlog = filtered.filter(item => !item.starts_at || !item.ends_at || !item.room_id);

  function selectActivity(id: string | null) {
    const next = new URLSearchParams(params);
    if (id) next.set("activity", id); else next.delete("activity");
    setParams(next);
  }

  async function refresh() {
    await Promise.all([refetch(), queryClient.invalidateQueries({ queryKey: ["events"] }), queryClient.invalidateQueries({ queryKey: ["history", event.id] })]);
  }

  async function removeRequirement() {
    if (!removal || busy) return;
    setBusy(true); setError(null);
    try {
      await api.savePlanningRules(event.id, removal.version, removal.rules);
      setRemoval(undefined);
      await refresh();
      toast.success("Saved requirement removed");
    } catch (caught) { setError(caught); await refetch(); }
    finally { setBusy(false); }
  }

  async function validate() {
    setBusy(true); setError(null);
    try {
      const validation = await api.validate(event.id);
      await refresh(); setShowDiagnostics(true);
      if (validation.feasible) toast.success("Schedule validated");
      else if (!validation.violations.every(item => item.code === "EMPTY_SCHEDULE")) toast.error("Resolve the listed schedule conflicts");
      else setError("Add at least one activity before validating.");
    } catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  async function generate() {
    if (busy || generatingPreview.current) return;
    generatingPreview.current = true;
    setBusy(true); setPlannerError(null); setResult(undefined);
    try {
      const preview = await api.plan(event.id, event.version, preferences, responsePreference);
      if (preview.response_preference) setResponsePreference(preview.response_preference);
      setResult(preview);
      // Refresh the saved list in the background, independently of preview display.
      void savedPreviews.refetch();
    }
    catch (caught) { setPlannerError(caught); }
    finally { generatingPreview.current = false; setBusy(false); }
  }

  async function approve() {
    if (!proposal || busy) return;
    setBusy(true); setPlannerError(null);
    try {
      const applied = await api.approveProposal(proposal.id, proposal.base_version, "schedule");
      toast.success(`Schedule updated to version ${applied.new_version}`);
      setPlanner(false); setResult(undefined); await refresh();
    } catch (caught) { setPlannerError(caught); await refetch(); } finally { setBusy(false); }
  }

  const issues = scheduleIssues(snapshot.validation.violations);
  const conflicts = new Set([...issues.conflict, ...issues.validation].flatMap(violation => violation.activity_ids));
  const unscheduledCount = new Set(issues.unscheduled.flatMap(issue => issue.activity_ids)).size;
  const unassignedCount = new Set(issues.resources.flatMap(issue => issue.activity_ids)).size;
  const issueLabels = [
    unscheduledCount ? `${unscheduledCount} unscheduled` : "",
    unassignedCount ? `${unassignedCount} need resources` : "",
    issues.conflict.length ? `${issues.conflict.length} ${issues.conflict.length === 1 ? "conflict" : "conflicts"}` : "",
    issues.validation.length ? `${issues.validation.length} ${issues.validation.length === 1 ? "validation issue" : "validation issues"}` : "",
    issues.missing.length ? "Missing information" : "",
  ].filter(Boolean);
  const plannerForm = <ValidatedForm className="grid gap-3" onSubmit={form => { form.preventDefault(); void generate(); }}>
    <label><span className="field-label">Scheduling preferences</span><textarea className="field-textarea" dir="auto" rows={4} minLength={3} maxLength={5000} required value={preferences}
      placeholder="Choose times and rooms automatically. Keep the panel separate from other sessions." onChange={e => setPreferences(e.target.value)} /></label>
    <div><Button type="submit" className="ai-button" loading={busy} hint="Check your rules and build a preview. Your schedule changes only when you apply it."><Sparkles size={17} />{busy && !result ? "Building a schedule…" : "Generate preview"}</Button></div>
  </ValidatedForm>;
  const filters = <div className="schedule-filters">
    <div className="filter-grid">
      <DateTimeField label="Day" min={startDay} max={endDay} value={activeDay} onChange={next => next && setDay(next)} />
      <label><span className="field-label">Room</span><select className="field-select" value={room} onChange={e => setRoom(e.target.value)}><option value="">All rooms</option>{rooms.map(r => <option value={r.id} key={r.id}>{r.name}</option>)}</select></label>
      <label><span className="field-label">Staff</span><select className="field-select" value={staff} onChange={e => setStaff(e.target.value)}><option value="">All staff</option>{resources.filter(r => r.kind === "STAFF").map(r => <option value={r.id} key={r.id}>{r.name}</option>)}</select></label>
      <label><span className="field-label">Activity status</span><select className="field-select" value={status} onChange={e => setStatus(e.target.value)}><option value="">Active</option><option value="CONFIRMED">Confirmed</option><option value="AT_RISK">At risk</option><option value="CANCELLED">Cancelled</option></select></label>
    </div>
    {requestedResource && <Button className="mt-2" variant="ghost" onClick={() => { const next = new URLSearchParams(params); next.delete("resource"); setParams(next); }}>Clear resource filter</Button>}
  </div>;
  return <>
    <WorkspaceBanner title="Schedule" guide={readonly ? readOnly : schedule} icon={CalendarRange} tone="blue" metadata={<span><Clock size={15} aria-hidden />{event.timezone}</span>}
      action={!readonly && <Button hint="Create a session with a duration, or assign its time and room now." onClick={() => selectActivity("new")}><Plus size={18} /> Add activity</Button>} />
    {!readonly && <section className="ai-feature workspace-ai-strip">
      <AIToolHeader title="AI Schedule Planner" description="Preview a timetable based on your activities and available resources." />
      <Button className="ai-button" hint="Describe your scheduling rules or let the planner choose times and rooms." onClick={() => { setPlanner(true); setPlannerError(null); }}><Sparkles size={17} /> AI Planner</Button>
    </section>}
    <section className="surface-card timeline-panel workspace-schedule-list">
      <header className="timeline-toolbar">
        <div className="section-label">{view === "timeline" ? <CalendarRange size={18} aria-hidden /> : <List size={18} aria-hidden />}<h2 className="panel-heading">{view === "list" ? "Scheduled activities" : "Room timeline"}</h2></div>
        <div className="timeline-toolbar-actions">
          {view === "timeline" && rooms.length > 0 && <label className="timeline-zoom"><ZoomIn size={17} aria-hidden />Zoom
            <input type="range" min={1} max={2.5} step={0.25} value={zoom} onChange={e => setZoom(Number(e.target.value))} />
          </label>}
          <div className="segmented" aria-label="Schedule view">
            <button aria-pressed={view === "timeline"} onClick={() => { if (view !== "timeline") { setZoom(1); setView("timeline"); } }}><Clock size={16} />Timeline</button>
            <button aria-pressed={view === "list"} onClick={() => setView("list")}><List size={16} />List</button>
          </div>
        </div>
      </header>
      {filters}
      {view === "timeline" && rooms.length > 0 ? <RoomTimeline
        activities={scheduled} rooms={rooms.filter(item => !room || item.id === room)}
        start={axisStart} end={axisEnd} timezone={event.timezone} conflicts={conflicts} onSelect={selectActivity} zoom={zoom}
      /> : view === "list" ? <div className="schedule-list-body">
        {scheduled.length ? <ul className="item-stack">{scheduled.map(item => <li key={item.id}><button className="text-link" onClick={() => selectActivity(item.id)}>{item.title}</button><span>{formatTime(item.starts_at, event.timezone)} – {formatTime(item.ends_at, event.timezone)} · {rooms.find(r => r.id === item.room_id)?.name}</span><StatusBadge status={item.status} /></li>)}</ul> : <p className="muted">No activities match this day and filters.</p>}
      </div> : <p className="timeline-empty">Add rooms to display the room timeline.</p>}
    </section>
    {backlog.length > 0 ? <section className="surface-card section-pad workspace-schedule-list mb-4">
      <WorkspaceSectionTitle title={`Unscheduled or unassigned (${backlog.length})`} icon={Clock} />
      <ul className="item-stack">{backlog.map(item => <li key={item.id}><button className="text-link" onClick={() => selectActivity(item.id)}>{item.title}</button><span>{item.duration_minutes ? `${item.duration_minutes} min` : "Room required"}</span><StatusBadge status={item.status} /></li>)}</ul>
    </section> : !activities.length && <EmptyState title="Your schedule is empty" message="Add activities to start planning available time and resources." />}

    <div className="schedule-support">
      <section className="surface-card section-pad schedule-check-panel">
        <div className="toolbar">
          <Button variant="ghost" hint={showDiagnostics ? "Hide the current schedule checks." : "See missing assignments and conflicts, with links to the affected items."} onClick={() => setShowDiagnostics(!showDiagnostics)} aria-expanded={showDiagnostics}>
            {issueLabels.length ? <AlertTriangle size={16} aria-hidden /> : <Check size={16} aria-hidden />}
            {issueLabels.length ? issueLabels.join(" · ") : "Schedule checks"}
          </Button>
          {!readonly && <Button variant="secondary" hint="Check the whole event for conflicts and missing assignments. A valid draft becomes Ready." loading={busy && !planner} onClick={validate}><Check size={17} /> Validate schedule</Button>}
        </div>
        <Failure error={error} />
        {showDiagnostics && <div className="schedule-check-results"><WorkspaceSectionTitle title="Schedule checks" icon={Check} /><DiagnosticList snapshot={snapshot} result={snapshot.validation} onActivity={selectActivity} /></div>}
      </section>
      {Boolean(dayOutages.length) && <section className="surface-card section-pad workspace-schedule-list schedule-outages"><WorkspaceSectionTitle title="Approved outages" icon={AlertTriangle} /><ul className="item-stack">{dayOutages.map(({ resource, outage, end }) => <li key={outage.incident_id}><strong>{resource.name}</strong><span>{formatTime(outage.starts_at, event.timezone)}–{formatTime(new Date(end).toISOString(), event.timezone)}{resource.kind === "EQUIPMENT" && ` · ${outage.unavailable_quantity ?? resource.quantity} of ${resource.quantity} unavailable`}</span></li>)}</ul></section>}
      {changes.length > 0 && <ReviewDisclosure title="Saved scheduling requirements">
        <ul className="item-stack">{changes.map((change, index) => <li key={index}>
          <span className="schedule-rule-lines">{change.lines.map(line => <span className="block" key={line}>{line}</span>)}</span>
          {!readonly && <Button variant="ghost" onClick={() => { setError(null); setRemoval(change); }}>Remove requirement</Button>}
        </li>)}</ul>
      </ReviewDisclosure>}
    </div>
    <Dialog open={Boolean(removal)} onOpenChange={open => !open && !busy && setRemoval(undefined)} title="Remove saved requirement?"
      description="Future planning will use the remaining event requirements.">
      <p>{removal?.lines.join(" ")}</p><Failure error={error} />
      <div className="form-actions"><Button variant="secondary" disabled={busy} onClick={() => setRemoval(undefined)}>Keep requirement</Button>
        <Button variant="danger" loading={busy} onClick={removeRequirement}>Remove</Button></div>
    </Dialog>

    <Dialog open={Boolean(selectedItem) || (selected === "new" && !readonly)} onOpenChange={open => !open && selectActivity(null)}
      title={selectedItem ? "Activity details" : "Add activity"} description={`All times use ${event.timezone}.`} placement="side">
      <ActivityEditor key={selected ?? "new"} readonly={readonly} item={selectedItem} snapshot={snapshot} saved={async () => { await refresh(); selectActivity(null); }} />
    </Dialog>
    <Dialog open={planner && !readonly} onOpenChange={open => !busy && setPlanner(open)} title="AI Schedule Planner"
      description={`${activities.length} ${activities.length === 1 ? "activity" : "activities"} · ${rooms.length} ${rooms.length === 1 ? "room" : "rooms"} · ${resources.filter(r => r.kind === "STAFF").length} staff`} placement="side" className="ai-dialog">
      <div className="guide-shortcut mb-3">
        <p>{proposal ? previewGuide.intro : plannerGuide.intro}</p>
        <GuideButton guide={proposal ? previewGuide : plannerGuide} />
      </div>
      {!proposal && plannerForm}
      <Failure error={plannerError} />
      {!result && !busy && Boolean(savedPreviews.data?.length) && <div className="mt-4">
        <Button variant="secondary" onClick={() => {
          const saved = savedPreviews.data?.[0];
          if (saved) setResult({ status: "FEASIBLE", base_version: saved.base_version, proposals: [saved] });
        }}>Review latest saved preview</Button>
      </div>}
      {!result && savedPreviews.isError && <Failure error={savedPreviews.error} />}
      {result && !proposal && <div className="soft-card p-3 mt-4" role="status">
        {result.questions?.length ? <ul className="list-disc ps-5">{result.questions.map(question => <li key={question} dir="auto">{question}</li>)}</ul> :
          result.reason ?? result.status.replaceAll("_", " ")}
      </div>}
      {proposal && <div className="review-content">
        <ProposalDetail snapshot={snapshot} proposal={proposal} />
        {preview.length > 0 && <ReviewDisclosure title="Full proposed timetable"><ul className="item-stack">{preview.map(item =>
          <li key={item.id}><strong>{item.title}</strong><span>{item.starts_at && item.ends_at && `${formatDate(item.starts_at, event.timezone)} · ${formatTime(item.starts_at, event.timezone)}–${formatTime(item.ends_at, event.timezone)}`}</span><span>{rooms.find(r => r.id === item.room_id)?.name}</span></li>)}</ul></ReviewDisclosure>}
        <ReviewDisclosure title="Adjust scheduling preferences">{plannerForm}</ReviewDisclosure>
        {proposal.base_version !== event.version && <p className="inline-error">This preview is stale. Generate it again.</p>}
        <div className="form-actions"><Button variant="secondary" hint="Discard this preview and keep the current schedule." disabled={busy} onClick={async () => {
          setBusy(true); setPlannerError(null);
          try { if (proposal.base_version === event.version) await api.rejectProposal(proposal.id); setResult(undefined); await queryClient.invalidateQueries({ queryKey: ["schedule-previews", event.id] }); toast.success("Schedule preview discarded"); }
          catch (error) { setPlannerError(error); } finally { setBusy(false); }
        }}>Discard preview</Button>
          <Button hint="Recheck and save the proposed timetable as a new event version." loading={busy} disabled={proposal.base_version !== event.version || !proposal.validation.feasible} onClick={approve}>Apply schedule</Button></div>
      </div>}
    </Dialog>
  </>;
}
