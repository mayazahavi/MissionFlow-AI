import { ValidatedForm } from "../components/ValidatedForm";
import { Archive, Check, ClipboardList, Play, Save, Settings } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { EventDetailsFields, eventPayload, fieldsFor, validateEventDetails } from "../components/EventDetailsFields";
import { Failure, WorkspaceBanner, WorkspaceSectionTitle } from "../components/WorkspaceUI";
import { StatusBadge } from "../components/StatusBadge";
import { Button } from "../components/ui/Button";
import { Dialog } from "../components/ui/Dialog";
import { useWorkspace } from "../features/events/WorkspaceContext";
import { api } from "../lib/api";
import { queryClient } from "../lib/query";
import type { EventSummary } from "../lib/types";

type Transition = "activate" | "complete" | "archive";

export function SettingsPage() {
  const { snapshot } = useWorkspace();
  return <EventSettings key={snapshot.event.version} event={snapshot.event} />;
}

function EventSettings({ event }: { event: EventSummary }) {
  const { refetch } = useWorkspace();
  const navigate = useNavigate();
  const [fields, setFields] = useState(() => fieldsFor(event));
  const [action, setAction] = useState<Transition>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const readonly = event.status === "COMPLETED" || event.status === "ARCHIVED";

  async function refresh() {
    await Promise.all([refetch(), queryClient.invalidateQueries({ queryKey: ["events"] }), queryClient.invalidateQueries({ queryKey: ["history", event.id] })]);
  }

  async function save(form: FormEvent) {
    form.preventDefault();
    if (busy || readonly) return;
    setError(null); setBusy(true);
    try {
      await api.updateEvent(event.id, event.version, eventPayload(fields, event));
      toast.success("Event details saved"); await refresh();
    } catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  async function transition() {
    if (!action || busy) return;
    setError(null); setBusy(true);
    try {
      await api.lifecycle(event.id, action, event.version);
      toast.success(action === "activate" ? "Event activated" : action === "complete" ? "Event completed" : "Event archived");
      setAction(undefined); await refresh();
      if (action === "archive") navigate("/events");
    } catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  return <>
    <WorkspaceBanner icon={Settings} title="Event settings" />
    <div className="settings-grid">
      <ValidatedForm className="surface-card section-pad workspace-settings-form grid gap-4" onSubmit={save} validate={data => validateEventDetails(data, event)}><WorkspaceSectionTitle title="Event details" icon={ClipboardList} />
        <EventDetailsFields value={fields} onChange={setFields} disabled={readonly || busy} />
        {!action && <Failure error={error} />}
        {!readonly && <div className="flex justify-end"><Button type="submit" loading={busy}><Save size={16} aria-hidden />Save event details</Button></div>}
      </ValidatedForm>
      <section className="surface-card section-pad workspace-status-panel self-start"><WorkspaceSectionTitle title="Event status" icon={Check} />
        <div className="mt-3 flex items-center gap-3"><StatusBadge status={event.status} /><span className="version-pill">Version {event.version}</span></div>
        {event.status === "ARCHIVED" && <p className="workspace-context-note text-sm">Archived events are read-only.</p>}
        {event.status === "DRAFT" && <p className="workspace-context-note text-sm">Assign activities and <Link className="text-link" to={`/events/${event.id}/schedule`}>validate the schedule</Link> before activation.</p>}
        <div className="flex items-start flex-col gap-3 mt-5">
          {event.status === "READY" && <Button onClick={() => { setError(null); setAction("activate"); }}><Play size={16} />Activate event</Button>}
          {event.status === "LIVE" && <Button onClick={() => { setError(null); setAction("complete"); }}><Check size={16} />Complete event</Button>}
          {event.status !== "ARCHIVED" && event.status !== "LIVE" && <Button variant="secondary" onClick={() => { setError(null); setAction("archive"); }}><Archive size={16} />Archive event</Button>}
        </div>
      </section>
    </div>
    <Dialog open={Boolean(action)} onOpenChange={open => !busy && !open && setAction(undefined)}
      title={action === "activate" ? "Activate event?" : action === "complete" ? "Complete event?" : "Archive event?"}
      description={action === "activate" ? "The server will check the current schedule before making the event live." : "This event becomes read-only and stays available in My Events and History."}>
      <Failure error={error} />
      <div className="form-actions"><Button variant="secondary" disabled={busy} onClick={() => setAction(undefined)}>Cancel</Button>
        <Button loading={busy} onClick={transition}>{action === "activate" ? "Activate event" : action === "complete" ? "Complete event" : "Archive event"}</Button></div>
    </Dialog>
  </>;
}
