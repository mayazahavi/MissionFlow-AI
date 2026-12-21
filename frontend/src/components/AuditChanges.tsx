import { ArrowRight, Box, CalendarDays, DoorOpen, Layers, UsersRound } from "lucide-react";
import type { ReactNode } from "react";

import { auditLabel } from "../lib/auditDisplay";
import { summarizePlanningRules } from "../lib/planningRules";
import type { ChangeDiff, EventSnapshot, PlanningRules } from "../lib/types";
import { formatDate, formatTime } from "../lib/utils";
import { ReviewDisclosure } from "./WorkspaceUI";

const referenceFields = new Set([
  "room_id", "venue_id", "resource_id", "activity_id", "predecessor_id", "successor_id",
  "other_activity_id", "assignment_resource_ids", "exclusive_activity_ids",
]);
const technicalFields = new Set(["id", "slug", "code", "activity_code", "updated_at", "created_at", "version", "old_version", "new_version", "base_version"]);
const collections = new Set(["resources", "activities", "planning_rules", "availability", "outages", "dependencies", "assignments", "metadata", "metadata_json"]);

function isDisplayField(key: string) {
  return !technicalFields.has(key) && (!key.endsWith("_id") || referenceFields.has(key));
}

function record(value: unknown, field?: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const data = value as Record<string, unknown>;
  if (field === "metadata" || field === "metadata_json") return { roles: data.roles };
  return data;
}

function meaningful(value: unknown) {
  if (value == null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  return typeof value !== "object" || Object.keys(value).length > 0;
}

function wideField(key: string, value: unknown) {
  if (key === "venue") return false;
  return ["name", "title", "description", "time_slot"].includes(key) || typeof value === "object" && value !== null;
}

function AuditEntity({ data, field, snapshot }: { data: Record<string, unknown>; field: string; snapshot: EventSnapshot }) {
  const titleKey = field === "resources" ? "name" : "title";
  const kind = typeof data.kind === "string" ? data.kind : undefined;
  const Icon = field === "activities" ? CalendarDays : kind === "ROOM" ? DoorOpen : kind === "STAFF" ? UsersRound : kind === "EQUIPMENT" ? Box : Layers;
  const details = Object.fromEntries(Object.entries(data).filter(([key, item]) =>
    key !== titleKey && !(key === "kind" && kind) && isDisplayField(key) && meaningful(item)));
  return <div className="audit-entity" data-kind={kind ?? (field === "activities" ? "ACTIVITY" : "OTHER")}>
    <div className="audit-entity-header">
      <span className="audit-entity-icon"><Icon size={18} aria-hidden /></span>
      <div><strong dir="auto">{String(data[titleKey])}</strong>{kind && <span>{auditLabel(kind)}</span>}</div>
    </div>
    {Object.keys(details).length > 0 && <AuditValue value={details} field={field} snapshot={snapshot} />}
  </div>;
}

function AuditValue({ value, field, snapshot }: { value: unknown; field: string; snapshot: EventSnapshot }): ReactNode {
  if (!meaningful(value)) return <span className="muted">—</span>;
  if (field === "time_slot" && Array.isArray(value)) return <>{value.map((time, index) =>
    <span key={index}>{index > 0 && " – "}<AuditValue value={time} field="start" snapshot={snapshot} /></span>)}</>;
  if (Array.isArray(value)) {
    if (value.every(item => typeof item === "string" || typeof item === "number")) {
      return <ul className="audit-inline-list">{value.map((item, index) =>
        <li key={index}><AuditValue value={item} field={field} snapshot={snapshot} /></li>)}</ul>;
    }
    const entities = field === "resources" || field === "activities";
    return <ul className={entities ? "audit-entity-grid" : "audit-value-list"}>{value.map((item, index) => {
      const data = record(item);
      const title = data[field === "resources" ? "name" : "title"];
      return <li key={index}>{entities && typeof title === "string" && title.trim()
        ? <AuditEntity data={data} field={field} snapshot={snapshot} /> : <AuditValue value={item} field={field} snapshot={snapshot} />}</li>;
    })}</ul>;
  }
  if (typeof value === "object") {
    const entries = Object.entries(record(value, field)).filter(([key, item]) => isDisplayField(key) && meaningful(item));
    if (field === "venue" && entries.length === 1 && entries[0][0] === "name") {
      return <AuditValue value={entries[0][1]} field="name" snapshot={snapshot} />;
    }
    return <dl className="audit-nested">
    {entries.map(([key, item]) =>
      <div key={key} data-wide={wideField(key, item)}><dt>{auditLabel(key)}</dt><dd><AuditValue value={item} field={key} snapshot={snapshot} /></dd></div>)}
    </dl>;
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return new Intl.NumberFormat("en").format(value);
  if (typeof value !== "string") return null;
  if (referenceFields.has(field)) {
    const entry = snapshot.activities.find(item => item.id === value)?.title
      ?? snapshot.resources.find(item => item.id === value)?.name
      ?? snapshot.event.venues.find(item => item.id === value)?.name;
    return <span dir="auto">{entry ?? "Former item"}</span>;
  }
  if (["starts_at", "ends_at", "start", "end", "restored_at", "fixed_start", "fixed_end", "preferred_start", "earliest_start", "latest_end"].includes(field) && Number.isFinite(Date.parse(value))) {
    return <time dateTime={value}>{formatDate(value, snapshot.event.timezone)} · {formatTime(value, snapshot.event.timezone)}</time>;
  }
  return <span dir="auto">{["kind", "status"].includes(field) ? auditLabel(value) : value}</span>;
}

function AuditRecord({ change, snapshot }: { change: ChangeDiff; snapshot: EventSnapshot }) {
  const before = record(change.before), after = record(change.after);
  const hasBefore = Object.keys(before).length > 0, hasAfter = Object.keys(after).length > 0;
  const side = hasBefore && !hasAfter ? "before" : !hasBefore && hasAfter ? "after" : undefined;
  const fields = change.fields ?? Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(key => [key, { before: before[key], after: after[key] }]));
  const groupedFields = { ...fields };
  if (fields.starts_at && fields.ends_at) {
    groupedFields.time_slot = {
      before: [fields.starts_at.before, fields.ends_at.before],
      after: [fields.starts_at.after, fields.ends_at.after],
    };
    delete groupedFields.starts_at;
    delete groupedFields.ends_at;
  }
  const entries = Object.entries(groupedFields).filter(([key, values]) => isDisplayField(key) &&
    (!side || meaningful(values[side])));
  const isGrouped = ([key, values]: typeof entries[number]) => collections.has(key) ||
    (key === "description" && [values.before, values.after].some(value => typeof value === "string" && value.length > 220));
  const primary = entries.filter(entry => !isGrouped(entry));
  const grouped = entries.filter(isGrouped);

  function row([key, values]: typeof entries[number], includeLabel = true) {
    return <div className="audit-change-row" key={key} data-field={key} data-wide={side ? wideField(key, values[side]) : true}>
      {includeLabel && <dt>{auditLabel(key)}</dt>}
      {side ? <dd><AuditValue field={key} value={values[side]} snapshot={snapshot} /></dd> :
        <dd className="audit-change-pair">
          <div><span>Before</span><AuditValue field={key} value={values.before} snapshot={snapshot} /></div>
          <ArrowRight size={15} aria-hidden />
          <div><span>After</span><AuditValue field={key} value={values.after} snapshot={snapshot} /></div>
        </dd>}
    </div>;
  }

  if (!entries.length) return null;
  return <section className="audit-record">
    {change.activity_title && <h4 dir="auto">{change.activity_title}</h4>}
    {primary.length > 0 && <dl className="audit-change-list" data-mode={side ? "snapshot" : "comparison"}>{primary.map(entry => row(entry))}</dl>}
    {grouped.map(entry => {
      const [key, values] = entry;
      if (key === "planning_rules" && !side) {
        const summarize = (value: unknown) => summarizePlanningRules(value as PlanningRules | undefined, snapshot.event.timezone,
          id => snapshot.activities.find(item => item.id === id)?.title ?? "Former activity",
          id => snapshot.resources.find(item => item.id === id)?.name ?? "Former room");
        const oldRules = summarize(values.before), newRules = summarize(values.after);
        const removed = oldRules.filter(line => !newRules.includes(line));
        const added = newRules.filter(line => !oldRules.includes(line));
        return <section className="grid gap-2" key={key}>
          <h4>Scheduling rule changes</h4>
          {removed.length > 0 && <ul className="item-stack">{removed.map(line => <li key={line}><strong>Before</strong><span>{line}</span></li>)}</ul>}
          {added.length > 0 && <ul className="item-stack">{added.map(line => <li key={line}><strong>After</strong><span>{line}</span></li>)}</ul>}
          <ReviewDisclosure title="Full planning rules"><dl>{row(entry, false)}</dl></ReviewDisclosure>
        </section>;
      }
      const count = side && Array.isArray(values[side]) ? values[side].length : null;
      return <ReviewDisclosure key={key} title={`${auditLabel(key)}${count === null ? "" : ` (${count})`}`}>
        {side ? <div className="audit-group-content"><AuditValue field={key} value={values[side]} snapshot={snapshot} /></div> : <dl>{row(entry, false)}</dl>}
      </ReviewDisclosure>;
    })}
  </section>;
}

export function AuditChanges({ diff, snapshot }: { diff: ChangeDiff[]; snapshot: EventSnapshot }) {
  return <div className="audit-changes">
    <h3>Changes</h3>
    {diff.length ? diff.map((change, index) => <AuditRecord key={index} change={change} snapshot={snapshot} />) :
      <p className="muted">No field changes recorded.</p>}
  </div>;
}
