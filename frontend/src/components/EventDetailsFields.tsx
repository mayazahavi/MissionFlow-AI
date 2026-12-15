import { DateTimeField } from "./DateTimeField";
import type { EventSummary } from "../lib/types";
import { localInput, timezoneISO } from "../lib/utils";

export interface EventFields {
  name: string; description: string; venue: string; timezone: string;
  starts: string; ends: string; attendance: string;
}

export function fieldsFor(event: EventSummary): EventFields {
  return { name: event.name, description: event.description, venue: event.venues[0]?.name ?? "",
    timezone: event.timezone, starts: localInput(event.starts_at, event.timezone),
    ends: localInput(event.ends_at, event.timezone), attendance: event.expected_attendance?.toString() ?? "" };
}

export function eventPayload(fields: EventFields, base?: EventSummary) {
  const timezone = fields.timezone.trim();
  const starts_at = base && fields.starts === localInput(base.starts_at, timezone) ?
    base.starts_at : timezoneISO(fields.starts, timezone);
  const ends_at = base && fields.ends === localInput(base.ends_at, timezone) ?
    base.ends_at : timezoneISO(fields.ends, timezone);
  if (Date.parse(ends_at) <= Date.parse(starts_at)) throw Error("The event end must follow the start.");
  return {
    name: fields.name.trim(), description: fields.description, timezone,
    starts_at, ends_at, expected_attendance: fields.attendance ? Number(fields.attendance) : null,
    venue: fields.venue.trim() ? { name: fields.venue.trim(), address: base?.venues[0]?.address ?? "", notes: base?.venues[0]?.notes ?? "" } : null,
  };
}

export function validateEventDetails(data: FormData, base?: EventSummary) {
  const nameErrors: Record<string, string> = data.has("event-name") && String(data.get("event-name")).trim().length < 3
    ? { "event-name": "Enter an event name with at least 3 characters." } : {};
  if (!data.has("event-timezone")) return nameErrors;
  const timezone = String(data.get("event-timezone")).trim();
  if (!timezone) return nameErrors;
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    return { ...nameErrors, "event-timezone": "Choose a valid time zone, such as Asia/Jerusalem." };
  }
  const times: Record<string, number> = {};
  const errors: Record<string, string> = { ...nameErrors };
  for (const field of ["event-start", "event-end"]) {
    const value = String(data.get(field) ?? "");
    if (!value.trim()) continue;
    const previous = field === "event-start" ? base?.starts_at : base?.ends_at;
    try {
      times[field] = previous && value.replace(" ", "T") === localInput(previous, timezone)
        ? Date.parse(previous) : Date.parse(timezoneISO(value, timezone));
    }
    catch (error) { errors[field] = error instanceof Error ? error.message : "Enter a valid date and time."; }
  }
  if (times["event-end"] <= times["event-start"]) errors["event-end"] = "Choose an end time after the start time.";
  return errors;
}

export function EventDetailsFields({ value, onChange, disabled = false, timezoneSuggestion, onConfirmTimeZone }: {
  value: EventFields; onChange: (fields: EventFields) => void; disabled?: boolean; timezoneSuggestion?: string | null;
  onConfirmTimeZone?: (fields: EventFields) => void;
}) {
  const update = (name: keyof EventFields, next: string) => onChange({ ...value, [name]: next });
  return <fieldset className="event-details-fields" disabled={disabled}>
    <div className="event-details-row">
      <label><span className="field-label">Event name</span><input name="event-name" className="field-input" dir="auto" required minLength={3} maxLength={180} value={value.name} onChange={e => update("name", e.target.value)} /></label>
      <label><span className="field-label">Venue</span><input className="field-input" dir="auto" minLength={2} maxLength={180} value={value.venue} onChange={e => update("venue", e.target.value)} /></label>
      <label><span className="field-label">Expected attendance</span><input className="field-input" type="number" min={0} max={1000000} value={value.attendance} onChange={e => update("attendance", e.target.value)} /></label>
    </div>
    <div className="event-details-row">
      <DateTimeField label="Start in event time zone" name="event-start" includeTime required value={value.starts} onChange={next => update("starts", next)} />
      <DateTimeField label="End in event time zone" name="event-end" includeTime required value={value.ends} onChange={next => update("ends", next)} />
      <div><label><span className="field-label">Time zone</span><input className="field-input" name="event-timezone" list="iana-zones" required value={value.timezone} onChange={e => update("timezone", e.target.value)} /><datalist id="iana-zones">{["UTC", "Asia/Jerusalem", ...Intl.supportedValuesOf("timeZone")].filter((zone, i, zones) => zones.indexOf(zone) === i).map(zone => <option key={zone} value={zone} />)}</datalist></label>
        {!value.timezone && timezoneSuggestion && <button type="button" className="text-link mt-1 text-sm" onClick={() => (onConfirmTimeZone ?? onChange)({ ...value, timezone: timezoneSuggestion })}>Use suggested time zone {timezoneSuggestion}</button>}
      </div>
    </div>
    <details className="event-description">
      <summary>Description <small>{value.description.trim() ? "Added" : "Optional"}</small></summary>
      <label><span className="sr-only">Event description</span><textarea className="field-textarea" dir="auto" rows={2} maxLength={4000} value={value.description} onChange={e => update("description", e.target.value)} /></label>
    </details>
  </fieldset>;
}
