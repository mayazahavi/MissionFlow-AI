import { DateTimeField } from "./DateTimeField";
import { ResourceRequirementFields } from "./ResourcePlanningFields";
import { ValidatedForm } from "./ValidatedForm";
import { ChevronDown } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import { api } from "../lib/api";
import type { Activity, EventSnapshot } from "../lib/types";
import { localInput, splitList, timezoneISO } from "../lib/utils";
import { Failure } from "./WorkspaceUI";
import { Button } from "./ui/Button";

export function ActivityEditor({ item, snapshot, saved, readonly }: {
  item?: Activity; snapshot: EventSnapshot; saved: () => Promise<void>; readonly: boolean;
}) {
  const event = snapshot.event;
  const [scheduled, setScheduled] = useState(Boolean(item?.starts_at));
  const [start, setStart] = useState(localInput(item?.starts_at ?? event.starts_at, event.timezone));
  const [end, setEnd] = useState(localInput(item?.ends_at, event.timezone));
  const [minutes, setMinutes] = useState(String(item?.duration_minutes ?? ""));
  const [assignments, setAssignments] = useState((item?.assignments ?? []).map(row => ({ resource_id: row.resource_id, units: row.units, role: row.role, required_capability: row.required_capability })));
  const [requirements, setRequirements] = useState(item?.resource_requirements ?? []);
  const [dependencies, setDependencies] = useState(snapshot.dependencies.filter(row => row.successor_id === item?.id).map(row => ({ predecessor_id: row.predecessor_id, minimum_gap_minutes: row.minimum_gap_minutes })));
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<unknown>();
  const locked = Boolean(item?.locked);
  const editable = !readonly && !locked;

  function timing(shouldSchedule: boolean) {
    if (shouldSchedule && !end && Number(minutes) > 0) {
      try {
        const suggested = new Date(Date.parse(timezoneISO(start, event.timezone)) + Number(minutes) * 60_000).toISOString();
        setEnd(localInput(suggested, event.timezone));
      } catch (caught) { setError(caught); }
    }
    setScheduled(shouldSchedule);
  }

  async function save(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (!editable || busy) return;
    const data = new FormData(form.currentTarget);
    const field = (key: string) => String(data.get(key) ?? "");
    setError(null); setBusy(true);
    try {
      const payload = {
        title: field("title").trim(), description: field("description"),
        starts_at: scheduled ? timezoneISO(field("start"), event.timezone) : null,
        ends_at: scheduled ? timezoneISO(field("end"), event.timezone) : null,
        duration_minutes: scheduled || !field("duration") ? null : Number(field("duration")),
        room_id: field("room") || null,
        expected_attendance: Number(field("attendance")), priority: Number(field("priority")),
        setup_minutes: Number(field("setup")), teardown_minutes: Number(field("teardown")),
        required_capabilities: splitList(field("features")),
        resource_requirements: requirements,
        assignments, dependencies, locked: field("locked") === "on", status: field("status"),
      };
      if (item) await api.updateActivity(event.id, item.id, event.version, payload);
      else await api.createActivity(event.id, event.version, { ...payload, code: `ACT-${crypto.randomUUID().slice(0, 8)}` });
      toast.success(item ? "Activity updated" : "Activity added");
      await saved();
    } catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  async function remove() {
    if (!item || busy) return;
    setError(null); setBusy(true);
    try { await api.deleteActivity(event.id, item.id, event.version); toast.success("Activity removed"); await saved(); }
    catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  const rooms = snapshot.resources.filter(r => r.kind === "ROOM" && r.is_active);
  const assignable = snapshot.resources.filter(r => r.kind !== "ROOM" && r.is_active);
  return <ValidatedForm onSubmit={save} className="activity-form grid gap-3">
    {locked && <p className="success-note">This activity is locked.</p>}
    {editable && <p className="field-hint">{scheduled
      ? "Set the start and end time. Lock the activity to keep its time, room and assignments fixed."
      : "Enter a duration for AI Planner. Choose Scheduled to set exact times yourself."}</p>}
    <fieldset className="field-grid" disabled={!editable || busy}>
      <label className="field-wide"><span className="field-label">Title</span><input name="title" dir="auto" className="field-input" required minLength={2} maxLength={200} defaultValue={item?.title} /></label>
      <label><span className="field-label">Timing</span><select value={scheduled ? "scheduled" : "backlog"} onChange={change => timing(change.target.value === "scheduled")} className="field-select">
        <option value="backlog">Unscheduled</option><option value="scheduled">Scheduled</option></select></label>
      <label><span className="field-label">Room</span><select className="field-select" name="room" defaultValue={item?.room_id ?? ""}>
        <option value="">Unassigned</option>{rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}</select></label>
      {scheduled ? <>
        <DateTimeField label="Start time" name="start" includeTime required value={start} onChange={setStart} />
        <DateTimeField label="End time" name="end" includeTime required value={end} onChange={setEnd} />
      </> : <label><span className="field-label">Duration in minutes</span><input name="duration" type="number" min={1} max={10080} className="field-input" value={minutes} onChange={e => setMinutes(e.target.value)} /></label>}
      <label><span className="field-label">Expected attendance</span><input name="attendance" type="number" min={0} max={1000000} required className="field-input" defaultValue={item?.expected_attendance ?? 0} /></label>
      {scheduled && <label className="check-line field-wide"><input name="locked" type="checkbox" defaultChecked={locked} />Lock this activity’s time, room and assignments</label>}
    </fieldset>
    <details className="form-section">
      <summary>Additional details<ChevronDown size={17} aria-hidden /></summary>
      <fieldset className="field-grid" disabled={!editable || busy}>
      <label className="field-wide"><span className="field-label">Description</span><textarea name="description" className="field-textarea" dir="auto" rows={2} maxLength={4000} defaultValue={item?.description} /></label>
      <label><span className="field-label">Priority</span><select name="priority" className="field-select" defaultValue={item?.priority ?? 3}>{[1,2,3,4,5].map(n => <option key={n}>{n}</option>)}</select></label>
      <label><span className="field-label">Setup minutes</span><input name="setup" type="number" min={0} max={1440} className="field-input" defaultValue={item?.setup_minutes ?? 0} /></label>
      <label><span className="field-label">Teardown minutes</span><input name="teardown" type="number" min={0} max={1440} className="field-input" defaultValue={item?.teardown_minutes ?? 0} /></label>
      <label><span className="field-label">Status</span><select name="status" className="field-select" defaultValue={item?.status ?? "CONFIRMED"}><option value="CONFIRMED">Confirmed</option><option value="AT_RISK">At risk</option><option value="CANCELLED">Cancelled</option></select></label>
      <label><span className="field-label">Required room features</span><input name="features" placeholder="Comma separated" className="field-input" defaultValue={item?.required_capabilities.join(", ")} /></label>
      </fieldset>
    </details>

    <details className="form-section">
      <summary>Staff and equipment requirements <span>{requirements.length || ""}</span><ChevronDown size={17} aria-hidden /></summary>
      <ResourceRequirementFields value={requirements} onChange={setRequirements} disabled={!editable || busy} />
    </details>
    <details className="form-section">
      <summary>Assigned staff and equipment <span>{assignments.length || ""}</span><ChevronDown size={17} aria-hidden /></summary>
      <fieldset className="grid gap-2" disabled={!editable || busy} aria-label="Staff and equipment">
      {assignable.length === 0 && <p className="muted">Add staff or equipment in Resources.</p>}
      {assignable.map(resource => {
        const assignment = assignments.find(row => row.resource_id === resource.id);
        return <div key={resource.id} className="assignment-row">
          <label className="check-line"><input type="checkbox" checked={Boolean(assignment)}
            onChange={change => setAssignments(rows => change.target.checked ? [...rows, { resource_id: resource.id, units: 1, role: "", required_capability: "" }] : rows.filter(row => row.resource_id !== resource.id))} />{resource.name}</label>
          {assignment && (resource.kind === "EQUIPMENT" ?
            <input className="field-input" aria-label={`Units of ${resource.name}`} type="number" min={1} max={resource.quantity} required value={assignment.units}
              onChange={e => setAssignments(rows => rows.map(row => row.resource_id === resource.id ? { ...row, units: Number(e.target.value) } : row))} /> :
            <input className="field-input" placeholder="Role / skill" aria-label={`Role for ${resource.name}`} value={assignment.role}
              onChange={e => setAssignments(rows => rows.map(row => row.resource_id === resource.id ? { ...row, role: e.target.value } : row))} />)}
          {assignment && <input className="field-input assignment-capability" aria-label={`Required capability for ${resource.name}`}
            placeholder="Required capability (optional)" maxLength={120} value={assignment.required_capability}
            onChange={e => setAssignments(rows => rows.map(row => row.resource_id === resource.id ? { ...row, required_capability: e.target.value } : row))} />}
        </div>;
      })}
      </fieldset>
    </details>
    <details className="form-section">
      <summary>Dependencies <span>{dependencies.length || ""}</span><ChevronDown size={17} aria-hidden /></summary>
      <fieldset className="grid gap-2" disabled={!editable || busy} aria-label="Dependencies">
      <p className="muted">Select activities that must end before this one starts.</p>
      {snapshot.activities.filter(row => row.id !== item?.id && row.status !== "CANCELLED").map(row => {
        const dependency = dependencies.find(dep => dep.predecessor_id === row.id);
        return <div className="assignment-row" key={row.id}>
          <label className="check-line"><input type="checkbox" checked={Boolean(dependency)}
            onChange={e => setDependencies(deps => e.target.checked ? [...deps, { predecessor_id: row.id, minimum_gap_minutes: 0 }] : deps.filter(dep => dep.predecessor_id !== row.id))} />{row.title}</label>
          {dependency && <input className="field-input" aria-label={`Gap after ${row.title} in minutes`} type="number" min={0} max={1440} required value={dependency.minimum_gap_minutes}
            onChange={e => setDependencies(deps => deps.map(dep => dep.predecessor_id === row.id ? { ...dep, minimum_gap_minutes: Number(e.target.value) } : dep))} />}
        </div>;
      })}
      </fieldset>
    </details>
    <Failure error={error} />
    <div className="form-actions">
      <div className="flex flex-wrap items-center gap-2">
        {item && !readonly && <Link className="text-link" to={`/events/${event.id}/incidents/report?activity=${item.id}`}>Report incident</Link>}
        {item && editable && (confirmDelete ?
          <Button type="button" variant="danger" loading={busy} onClick={remove}>Confirm removal</Button> :
          <Button type="button" variant="ghost" onClick={() => setConfirmDelete(true)}>Remove activity</Button>)}
      </div>
      {editable && <Button type="submit" loading={busy}
        hint={scheduled ? "Save the activity with the selected times and assignments." : "Save this activity for later scheduling."}>
        {item ? "Save activity" : "Add activity"}</Button>}
    </div>
  </ValidatedForm>;
}
