import { availabilityInUtc, ResourceAvailabilityFields } from "../components/ResourcePlanningFields";
import { ValidatedForm } from "../components/ValidatedForm";
import { Blocks, Box, CalendarDays, ChevronRight, Clock, DoorOpen, Plus, Search, UsersRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { EmptyState } from "../components/Feedback";
import { Failure, WorkspaceBanner } from "../components/WorkspaceUI";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Dialog } from "../components/ui/Dialog";
import { useWorkspace } from "../features/events/WorkspaceContext";
import { resources as resourceGuide, readOnly } from "../features/guidance/guides";
import { ActionHint } from "../components/ui/ActionHint";
import { api } from "../lib/api";
import { queryClient } from "../lib/query";
import type { Resource, ResourceKind } from "../lib/types";
import { formatDate, formatTime, splitList } from "../lib/utils";

const tabs = [
  { kind: "ROOM", title: "Rooms", singular: "room", Icon: DoorOpen, hint: "Set the room’s capacity, built-in features and available hours." },
  { kind: "STAFF", title: "Staff", singular: "staff member", Icon: UsersRound, hint: "Add a team member, their roles, skills and shifts." },
  { kind: "EQUIPMENT", title: "Equipment", singular: "equipment", Icon: Box, hint: "Enter the number of units and when they are available." },
] as const;

export function ResourcesPage() {
  const { snapshot, refetch, canManage } = useWorkspace();
  const { event, resources, activities } = snapshot;
  const [params, setParams] = useSearchParams();
  const selected = resources.find(row => row.id === params.get("resource"));
  const [tab, setTab] = useState<ResourceKind>(selected?.kind ?? "ROOM");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [restoring, setRestoring] = useState<string>();
  const [restoreError, setRestoreError] = useState<unknown>();
  const readonly = !canManage || event.status === "ARCHIVED" || event.status === "COMPLETED";
  const labels = tabs.find(item => item.kind === tab)!;
  const DetailIcon = tabs.find(item => item.kind === selected?.kind)?.Icon ?? Blocks;
  const rows = resources.filter(row => row.kind === tab &&
    [row.name, row.code, ...row.capabilities].some(value => value.toLowerCase().includes(search.toLowerCase().trim())));
  const assigned = selected ? activities.filter(row => row.room_id === selected.id || row.assignments.some(a => a.resource_id === selected.id)) : [];
  const select = (id?: string) => id ? setParams({ resource: id }) : setParams({});

  async function refresh() {
    await Promise.all([refetch(), queryClient.invalidateQueries({ queryKey: ["history", event.id] })]);
  }

  async function restore(resource: string, incident: string) {
    setRestoring(incident); setRestoreError(null);
    try { await api.restoreResource(event.id, resource, incident, event.version); await refresh(); toast.success("Resource restored"); }
    catch (error) { setRestoreError(error); } finally { setRestoring(undefined); }
  }

  return <>
    <WorkspaceBanner icon={Blocks} title="Resources" tone="blue" guide={readonly ? readOnly : resourceGuide}
      action={!readonly && <Button hint={labels.hint} onClick={() => setCreating(true)}><Plus size={18} />Add {labels.singular}</Button>} />
    <div className="toolbar workspace-filter-panel mb-4">
      <div className="segmented" aria-label="Resource type">{tabs.map(({ kind, title, Icon }) => <button aria-pressed={tab === kind} key={kind} onClick={() => { setTab(kind); select(); setEditing(false); }}>
        <Icon size={16} aria-hidden />{title} ({resources.filter(row => row.kind === kind).length})</button>)}</div>
      <label className="search-input"><Search size={17} aria-hidden /><input aria-label="Search resources" placeholder="Search resources" value={search} onChange={e => setSearch(e.target.value)} /></label>
    </div>
    {rows.length ? <div className="resource-grid">{rows.map(row => {
      const hasOutage = row.outages?.some(outage => !outage.restored_at && Date.parse(outage.ends_at) > Date.now());
      return <ActionHint key={row.id} text="View availability, outages and assigned activities.">
      <button type="button" className="surface-card workspace-resource-card" data-kind={row.kind} onClick={() => select(row.id)}>
        <span className="workspace-record-icon"><labels.Icon size={20} aria-hidden /></span>
        <span className="workspace-resource-content"><strong dir="auto">{row.name}</strong><span className="workspace-resource-chips">
          <Badge>{row.kind === "ROOM" ? `${row.capacity} ${row.capacity === 1 ? "seat" : "seats"}` : row.kind === "EQUIPMENT" ? `${row.quantity} ${row.quantity === 1 ? "unit" : "units"}` : row.capabilities.join(", ") || "Staff member"}</Badge>
          <Badge tone={hasOutage ? "warning" : "neutral"}>{hasOutage ? "Approved outages" : row.availability.length ? `${row.availability.length} availability windows` : "Follows event hours"}</Badge>
        </span></span>
        <ChevronRight size={18} aria-hidden />
      </button></ActionHint>;
    })}</div> :
      <EmptyState title={search ? "No matching resources" : `No ${labels.title.toLowerCase()} yet`}
        message={search ? "Try a name, capability or resource code." : "Add resources to use them in the schedule."} />}
    <Dialog open={creating || Boolean(selected)} onOpenChange={open => { if (!open) { setCreating(false); setEditing(false); select(); } }}
      title={creating ? `Add ${labels.singular}` : selected?.name ?? "Resource"} description={`Availability uses ${event.timezone}.`} placement="side">
      {creating || editing ? <ResourceForm key={selected?.id ?? tab} resource={creating ? undefined : selected} kind={creating ? tab : selected?.kind ?? tab}
        saved={async (row) => { await refresh(); setCreating(false); setEditing(false); select(row.id); }} /> :
        selected && <div className="resource-detail grid gap-4" data-kind={selected.kind}>
          <section className="resource-detail-summary"><span className="resource-detail-icon"><DetailIcon size={25} aria-hidden /></span><div className="flex flex-wrap gap-2">{selected.kind === "ROOM" && <Badge>{selected.capacity} seats</Badge>}
            {selected.kind === "EQUIPMENT" && <Badge>{selected.quantity} {selected.quantity === 1 ? "unit" : "units"}</Badge>}
            {selected.capabilities.map(skill => <Badge key={skill}>{skill}</Badge>)}{selected.kind === "STAFF" && selected.capabilities.length === 0 && <Badge>Staff member</Badge>}</div>
          {Array.isArray(selected.metadata_json.roles) && Boolean(selected.metadata_json.roles.length) && <p className="muted resource-detail-roles">Roles · {selected.metadata_json.roles.join(", ")}</p>}</section>
          <section className="resource-detail-section"><h3 className="panel-heading"><Clock size={17} aria-hidden />Availability</h3>
            {selected.availability.length ? <ul className="item-stack">{selected.availability.map((window, i) =>
              <li key={i}>{formatDate(window.start, event.timezone)} · {formatTime(window.start, event.timezone)} to {formatDate(window.end, event.timezone)} · {formatTime(window.end, event.timezone)}</li>)}</ul> : <p className="muted">Base hours follow the event schedule.</p>}
          </section>
          {selected.kind === "EQUIPMENT" && Boolean(selected.effective_capacity?.length) && <section className="resource-detail-section">
            <h3 className="panel-heading"><Box size={17} aria-hidden />Effective equipment capacity</h3>
            <ul className="item-stack">{selected.effective_capacity?.map(([start, end, units]) =>
              <li key={start}><span>{formatDate(start, event.timezone)} · {formatTime(start, event.timezone)} to {formatDate(end, event.timezone)} · {formatTime(end, event.timezone)}</span>
                <strong>{units} {units === 1 ? "unit" : "units"} available</strong></li>)}</ul>
          </section>}
          {Boolean(selected.outages?.length) && <section className="resource-detail-section grid gap-3"><h3 className="panel-heading"><Clock size={17} aria-hidden />Approved outages</h3>
            {selected.outages.map(outage => <article className="soft-card p-3" key={outage.incident_id}>
              <strong>{formatDate(outage.starts_at, event.timezone)} · {formatTime(outage.starts_at, event.timezone)} to {formatDate(outage.ends_at, event.timezone)} · {formatTime(outage.ends_at, event.timezone)}</strong>
              {selected.kind === "EQUIPMENT" && <p className="muted">
                {outage.unavailable_quantity ?? outage.total_quantity ?? selected.quantity} of {outage.total_quantity ?? selected.quantity} units unavailable during this outage
                {Boolean(outage.unit_numbers?.length) && ` · Unit ${outage.unit_numbers!.length === 1 ? "number" : "numbers"} ${outage.unit_numbers!.join(", ")}`}
              </p>}
              <div className="toolbar mt-2"><Link className="text-link" to={`/events/${event.id}/incidents/${outage.incident_id}`}>View incident</Link>
                {outage.restored_at ? <Badge tone="verified">Resource restored</Badge> : Date.parse(outage.ends_at) <= Date.now() ? <Badge>Window ended</Badge> : !readonly &&
                  <Button size="sm" variant="secondary" hint="End this outage early so the resource can be used again." disabled={Boolean(restoring)} loading={restoring === outage.incident_id} onClick={() => restore(selected.id, outage.incident_id)}>Restore availability</Button>}
              </div>
            </article>)}<Failure error={restoreError} />
          </section>}
          <section className="resource-detail-section"><h3 className="panel-heading"><CalendarDays size={17} aria-hidden />Assigned activities</h3>
            {assigned.length ? <ul className="item-stack">{assigned.map(row => <li key={row.id}><Link className="text-link" to={`/events/${event.id}/schedule?activity=${row.id}`}>{row.title}</Link></li>)}</ul> : <p className="muted">No assigned activities.</p>}
          </section>
          <div className="form-actions">
            <Link className="text-link" to={`/events/${event.id}/schedule?resource=${selected.id}`}>View schedule</Link>
            {!readonly && <Button hint="Change this resource’s details and availability." onClick={() => setEditing(true)}>Edit resource</Button>}
          </div>
        </div>}
    </Dialog>
  </>;
}

function ResourceForm({ resource, kind, saved }: { resource?: Resource; kind: ResourceKind; saved: (row: Resource) => Promise<void> }) {
  const { snapshot, refetch } = useWorkspace();
  const event = snapshot.event;
  const [, setParams] = useSearchParams();
  const [windows, setWindows] = useState(resource?.availability ?? []);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<unknown>();

  async function save(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (busy) return;
    const data = new FormData(form.currentTarget);
    setBusy(true); setError(null);
    try {
      const payload = {
        name: String(data.get("name")).trim(), kind,
        code: resource?.code ?? `RES-${crypto.randomUUID().slice(0, 8)}`,
        venue_id: resource?.venue_id ?? null,
        capacity: kind === "ROOM" ? Number(data.get("capacity")) : null,
        quantity: kind === "EQUIPMENT" ? Number(data.get("quantity")) : 1,
        capabilities: splitList(String(data.get("capabilities"))), metadata: { ...resource?.metadata_json, ...(kind === "STAFF" ? { roles: splitList(String(data.get("roles"))) } : {}) },
        availability: windows.map(row => availabilityInUtc(row, event.timezone)),
      };
      const row = resource ? await api.updateResource(event.id, resource.id, event.version, payload) :
        await api.createResource(event.id, event.version, payload);
      toast.success("Resource saved"); await saved(row);
    } catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  async function remove() {
    if (!resource || busy) return;
    setBusy(true); setError(null);
    try {
      await api.deleteResource(event.id, resource.id, event.version);
      await refetch(); await queryClient.invalidateQueries({ queryKey: ["history", event.id] });
      setParams({}); toast.success("Resource removed");
    } catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  return <ValidatedForm onSubmit={save} className="grid gap-5">
    <fieldset className="field-grid" disabled={busy}>
      <label className="field-wide"><span className="field-label">Name</span><input className="field-input" name="name" required maxLength={160} minLength={2} defaultValue={resource?.name} dir="auto" /></label>
      {kind !== "STAFF" && <label><span className="field-label">{kind === "ROOM" ? "Capacity" : "Quantity"}</span>
        <input name={kind === "ROOM" ? "capacity" : "quantity"} className="field-input" required type="number" min={1} max={kind === "ROOM" ? 1_000_000 : 100_000} defaultValue={kind === "ROOM" ? resource?.capacity ?? "" : resource?.quantity ?? 1} /></label>}
      <label><span className="field-label">Capabilities or skills</span><input name="capabilities" className="field-input" placeholder="Comma separated" defaultValue={resource?.capabilities.join(", ")} /></label>
      {kind === "STAFF" && <label><span className="field-label">Roles</span><input name="roles" className="field-input" placeholder="Comma separated" defaultValue={Array.isArray(resource?.metadata_json.roles) ? resource.metadata_json.roles.join(", ") : ""} /></label>}
    </fieldset>
    <section className="edit-row"><h3 className="field-label">{kind === "STAFF" ? "Shifts" : "Availability windows"}</h3>
      <ResourceAvailabilityFields value={windows} onChange={setWindows} timezone={event.timezone} required disabled={busy} />
    </section>
    <Failure error={error} />
    <div className="form-actions"><div>{resource && <Button type="button" variant={confirmRemove ? "danger" : "ghost"} disabled={busy} onClick={() => confirmRemove ? void remove() : setConfirmRemove(true)}>{confirmRemove ? "Confirm removal" : "Remove resource"}</Button>}</div>
      <Button type="submit" hint="Save these details and availability for the event schedule." loading={busy}>Save resource</Button></div>
  </ValidatedForm>;
}
