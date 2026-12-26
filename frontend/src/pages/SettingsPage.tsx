import { ValidatedForm } from "../components/ValidatedForm";
import { Archive, Check, ClipboardList, Play, Save, Settings } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { EventDetailsFields, eventPayload, fieldsFor, validateEventDetails } from "../components/EventDetailsFields";
import { Failure, WorkspaceBanner, WorkspaceSectionTitle } from "../components/WorkspaceUI";
import { StatusBadge } from "../components/StatusBadge";
import { Button } from "../components/ui/Button";
import { Dialog } from "../components/ui/Dialog";
import { useWorkspace } from "../features/events/WorkspaceContext";
import { settings, readOnly } from "../features/guidance/guides";
import { useAuth } from "../features/auth/AuthContext";
import { api, ApiError } from "../lib/api";
import { queryClient } from "../lib/query";
import type { EventSummary } from "../lib/types";
import { localInput } from "../lib/utils";

type Transition = "activate" | "complete" | "archive";

export function SettingsPage() {
  const { snapshot } = useWorkspace();
  return <EventSettings key={snapshot.event.id} event={snapshot.event} />;
}

function EventSettings({ event }: { event: EventSummary }) {
  const { refetch } = useWorkspace();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [base, setBase] = useState(event);
  const [fields, setFields] = useState(() => fieldsFor(event));
  const clockZone = useRef(event.timezone);
  const [action, setAction] = useState<Transition>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const transitionTrigger = useRef<HTMLButtonElement | null>(null);
  const canManage = user?.role === "MANAGER";
  const readonly = !canManage || event.status === "COMPLETED" || event.status === "ARCHIVED";
  const stale = event.version !== base.version || (error instanceof ApiError && error.code === "STALE_EVENT_VERSION");

  function updateFields(next: typeof fields) {
    const zone = next.timezone.trim();
    if (zone !== clockZone.current) {
      try {
        const start = localInput(base.starts_at, zone);
        const end = localInput(base.ends_at, zone);
        if (next.starts === localInput(base.starts_at, clockZone.current)) next = { ...next, starts: start };
        if (next.ends === localInput(base.ends_at, clockZone.current)) next = { ...next, ends: end };
        clockZone.current = zone;
      } catch {
        // Keep entered clocks while the user is still typing the time zone.
      }
    }
    setFields(next);
  }

  async function reviewLatest() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const latest = (await api.snapshot(event.id)).event;
      const former = { ...fieldsFor(base), starts: localInput(base.starts_at, clockZone.current), ends: localInput(base.ends_at, clockZone.current) };
      const updated = fieldsFor(latest);
      const edits = (Object.keys(fields) as (keyof typeof fields)[]).filter(key => fields[key] !== former[key]);
      for (const key of edits) updated[key] = fields[key];
      if (updated.timezone === clockZone.current) {
        if (!edits.includes("starts")) updated.starts = localInput(latest.starts_at, clockZone.current);
        if (!edits.includes("ends")) updated.ends = localInput(latest.ends_at, clockZone.current);
      } else {
        clockZone.current = latest.timezone;
      }
      setBase(latest);
      setFields(updated);
      setAction(undefined);
      setError(null);
      await refresh();
    } catch (caught) { setError(caught); } finally { pending.current = false; setBusy(false); }
  }

  async function refresh() {
    await Promise.all([refetch(), queryClient.invalidateQueries({ queryKey: ["events"] }), queryClient.invalidateQueries({ queryKey: ["history", event.id] })]);
  }

  async function save(form: FormEvent) {
    form.preventDefault();
    if (pending.current || readonly || stale) return;
    pending.current = true;
    setError(null); setBusy(true);
    try {
      const saved = await api.updateEvent(event.id, base.version, eventPayload(fields, base));
      clockZone.current = saved.timezone;
      setBase(saved);
      setFields(fieldsFor(saved));
      toast.success("Event details saved"); await refresh();
    } catch (caught) { setError(caught); } finally { pending.current = false; setBusy(false); }
  }

  async function transition() {
    if (!action || pending.current || stale || !canManage) return;
    pending.current = true;
    setError(null); setBusy(true);
    try {
      const saved = await api.lifecycle(event.id, action, base.version);
      setBase(saved);
      toast.success(action === "activate" ? "Event activated" : action === "complete" ? "Event completed" : "Event archived");
      setAction(undefined); await refresh();
      if (action === "archive") navigate("/events");
    } catch (caught) { setError(caught); } finally { pending.current = false; setBusy(false); }
  }

  function openTransition(next: Transition, trigger: HTMLButtonElement) {
    transitionTrigger.current = trigger;
    setError(null);
    setAction(next);
  }

  return <>
    <WorkspaceBanner icon={Settings} title="Event settings" tone="neutral" guide={readonly ? readOnly : settings} />
    <div className="settings-grid">
      <ValidatedForm className="surface-card section-pad workspace-settings-form grid gap-4" onSubmit={save} validate={data => validateEventDetails(data, base)}><WorkspaceSectionTitle title="Event details" icon={ClipboardList} />
        <EventDetailsFields value={fields} onChange={updateFields} disabled={readonly || busy} />
        {!readonly && <p className="field-hint">Changing the time zone keeps the same instants. Edit the clock fields to move the event.</p>}
        {!action && stale && <p role="status">The event changed. <button type="button" className="text-link" disabled={busy} onClick={() => void reviewLatest()}>Review latest version</button> and check your edits before saving.</p>}
        {!action && <Failure error={error} />}
        {!readonly && <div className="flex justify-end"><Button type="submit" hint="Save the event details and record the change in History." loading={busy} disabled={stale}><Save size={16} aria-hidden />Save event details</Button></div>}
      </ValidatedForm>
      <section className="surface-card section-pad workspace-status-panel self-start"><WorkspaceSectionTitle title="Event status" icon={Check} />
        <div className="mt-3 flex items-center gap-3"><StatusBadge status={event.status} /><span className="version-pill">Version {event.version}</span></div>
        {event.status === "ARCHIVED" && <p className="workspace-context-note text-sm">Archived events are read-only.</p>}
        {event.status === "DRAFT" && <p className="workspace-context-note text-sm">Assign activities and <Link className="text-link" to={`/events/${event.id}/schedule`}>validate the schedule</Link> before activation.</p>}
        {canManage && <div className="flex items-start flex-col gap-3 mt-5">
          {event.status === "READY" && <Button hint="Review the final checks before making the event live." onClick={event => openTransition("activate", event.currentTarget)}><Play size={16} />Activate event</Button>}
          {event.status === "LIVE" && <Button hint="Finish this event and make its records read-only." onClick={event => openTransition("complete", event.currentTarget)}><Check size={16} />Complete event</Button>}
          {event.status !== "ARCHIVED" && event.status !== "LIVE" && <Button variant="secondary" hint="Keep this event in My Events as a read-only record." onClick={event => openTransition("archive", event.currentTarget)}><Archive size={16} />Archive event</Button>}
        </div>}
      </section>
    </div>
    <Dialog open={Boolean(action)} onOpenChange={open => !busy && !open && setAction(undefined)}
      onCloseAutoFocus={closeEvent => {
        const trigger = transitionTrigger.current;
        transitionTrigger.current = null;
        if (!trigger?.isConnected) return;
        closeEvent.preventDefault();
        trigger.focus({ preventScroll: true });
      }}
      title={action === "activate" ? "Activate event?" : action === "complete" ? "Complete event?" : "Archive event?"}
      description={action === "activate" ? "The server will check the current schedule before making the event live." : "This event becomes read-only and stays available in My Events and History."}>
      <Failure error={error} />
      {stale && <p role="status">The event changed. <button type="button" className="text-link" disabled={busy} onClick={() => void reviewLatest()}>Review latest version</button> before continuing.</p>}
      <div className="form-actions"><Button variant="secondary" disabled={busy} onClick={() => setAction(undefined)}>Cancel</Button>
        <Button loading={busy} disabled={stale} onClick={transition}>{action === "activate" ? "Activate event" : action === "complete" ? "Complete event" : "Archive event"}</Button></div>
    </Dialog>
  </>;
}
