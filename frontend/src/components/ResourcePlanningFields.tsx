import { Plus, Trash2 } from "lucide-react";

import type { ResourceRequirement } from "../lib/types";
import { localInput, timezoneISO } from "../lib/utils";
import { DateTimeField } from "./DateTimeField";
import { Button } from "./ui/Button";

export type AvailabilityInput = { start: string; end: string; local_start?: string | null; local_end?: string | null };
const absoluteTime = /(?:Z|[+-]\d{2}:\d{2})$/;

export function availabilityInUtc(window: AvailabilityInput, timezone: string): AvailabilityInput {
  const instant = (value: string) => absoluteTime.test(value) ? new Date(value).toISOString() : timezoneISO(value, timezone);
  const start = instant(window.start);
  const end = instant(window.end);
  if (Date.parse(end) <= Date.parse(start)) throw new Error("Availability must end after it starts.");
  return { start, end };
}

function availabilityLocal(value: string, timezone: string) {
  if (absoluteTime.test(value) && timezone && Number.isFinite(Date.parse(value))) {
    try { return localInput(value, timezone); } catch { return value.slice(0, 16); }
  }
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ? value.slice(0, 16) : "";
}

export function ResourceAvailabilityFields({ value, onChange, timezone, required, disabled }: {
  value: AvailabilityInput[]; onChange: (rows: AvailabilityInput[]) => void; timezone: string; required?: boolean; disabled?: boolean;
}) {
  return <fieldset className="grid gap-2" disabled={disabled} aria-label="Availability windows">
    {!value.length && <p className="muted text-sm">Follows event hours</p>}
    {value.map((row, index) => <div className="field-grid" key={index}>
      {(["start", "end"] as const).map(key => {
        const clock = availabilityLocal(row[key], timezone);
        return <div key={key}><DateTimeField label={key === "start" ? "Window start" : "Window end"}
          includeTime required={required} value={clock} onChange={next => onChange(value.map((entry, i) => i === index ? {
            ...entry, [key]: next, [`local_${key}`]: next || null,
          } : entry))} />
          {!clock && row[key] && <span className="muted text-sm">Reported as {row[key]}</span>}
        </div>;
      })}
      <div><Button variant="ghost" type="button" onClick={() => onChange(value.filter((_, i) => i !== index))}>Remove window</Button></div>
    </div>)}
    <div><Button type="button" variant="secondary" disabled={value.length >= 50}
      hint="Specify a period when this resource is available. Add a window for each shift or time range."
      onClick={() => onChange([...value, { start: "", end: "" }])}><Plus size={15} aria-hidden />Add window</Button></div>
  </fieldset>;
}

export function ResourceRequirementFields({ value, onChange, disabled }: {
  value: ResourceRequirement[]; onChange: (rows: ResourceRequirement[]) => void; disabled?: boolean;
}) {
  const update = (index: number, change: Partial<ResourceRequirement>) => onChange(value.map((row, i) => i === index ? { ...row, ...change } : row));
  return <div className="grid gap-3">
    {(["STAFF", "EQUIPMENT"] as const).map(kind => <fieldset className="grid gap-2" key={kind} disabled={disabled}>
      <legend className="field-label">{kind === "STAFF" ? "Required staff roles and skills" : "Required equipment"}</legend>
      {value.map((row, index) => row.kind === kind && <div className="field-grid" key={index}>
        {kind === "STAFF" && <label><span className="field-label">Role</span><input className="field-input" maxLength={120} required={!row.capability.trim()} value={row.role} onChange={e => update(index, { role: e.target.value })} /></label>}
        <label><span className="field-label">{kind === "STAFF" ? "Skill" : "Equipment capability"}</span><input className="field-input" maxLength={120} required={!row.role.trim()} value={row.capability} onChange={e => update(index, { capability: e.target.value })} /></label>
        <label><span className="field-label">{kind === "STAFF" ? "People" : "Units"}</span><input className="field-input" type="number" min={1} max={kind === "STAFF" ? 100 : 100000} required value={row.units || ""} onChange={e => update(index, { units: Number(e.target.value) })} /></label>
        <div><Button variant="ghost" type="button" onClick={() => onChange(value.filter((_, i) => i !== index))}><Trash2 size={15} aria-hidden />Remove requirement</Button></div>
      </div>)}
      <div><Button type="button" variant="secondary" disabled={value.length >= 25}
        hint={kind === "STAFF" ? "Specify a role or skill and how many people are needed." : "Specify an equipment capability and the number of units needed."}
        onClick={() => onChange([...value, { kind, role: "", capability: "", units: 1 }])}>
        <Plus size={15} aria-hidden />{kind === "STAFF" ? "Add staff requirement" : "Add equipment requirement"}
      </Button></div>
    </fieldset>)}
  </div>;
}
