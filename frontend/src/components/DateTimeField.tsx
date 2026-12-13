import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

const weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dayLabel = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

function addDays(value: Date, count: number) {
  const date = new Date(value);
  date.setUTCDate(date.getUTCDate() + count);
  return date;
}

function monthStart(value: Date, delta = 0) {
  const date = new Date(value);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date;
}

function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function parse(value: string, includeTime: boolean) {
  const normalized = value.trim().replace(" ", "T");
  const pattern = includeTime ? /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/ : /^\d{4}-\d{2}-\d{2}$/;
  if (!pattern.test(normalized)) return null;
  const date = new Date(`${normalized.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && dayKey(date) === normalized.slice(0, 10) ? normalized : null;
}

export function DateTimeField({
  label, name, value, defaultValue = "", onChange, required, includeTime = false, min, max,
}: {
  label: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  required?: boolean;
  includeTime?: boolean;
  min?: string;
  max?: string;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState((value ?? defaultValue).replace("T", " "));
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState("");
  const [focusedDay, setFocusedDay] = useState("");
  const [month, setMonth] = useState(() => monthStart(new Date()));
  const [hour, setHour] = useState("09");
  const [minute, setMinute] = useState("00");
  const [blurred, setBlurred] = useState(false);
  const format = includeTime ? "YYYY-MM-DD HH:mm" : "YYYY-MM-DD";

  useEffect(() => {
    if (value !== undefined) setDraft(value.replace("T", " "));
  }, [value]);

  function rangeMessage(date: string) {
    if (min && date < min) return `Choose ${min} or a later date.`;
    if (max && date > max) return `Choose ${max} or an earlier date.`;
    return "";
  }

  function message(raw: string) {
    if (!raw.trim()) return "";
    const date = parse(raw, includeTime);
    return date ? rangeMessage(date.slice(0, 10)) : `Enter a valid ${includeTime ? "date and time" : "date"} (${format}).`;
  }

  useEffect(() => {
    inputRef.current?.setCustomValidity(message(draft));
  });

  function choose(raw: string) {
    setDraft(raw);
    inputRef.current?.setCustomValidity(message(raw));
    const parsed = parse(raw, includeTime);
    if (!raw.trim()) onChange?.("");
    else if (parsed && !rangeMessage(parsed.slice(0, 10))) onChange?.(parsed);
  }

  function showCalendar() {
    if (triggerRef.current?.matches(":disabled")) return;
    const parsed = parse(draft, includeTime);
    const today = dayKey(new Date());
    const current = parsed?.slice(0, 10) ?? (min && today < min ? min : max && today > max ? max : today);
    setSelection(current);
    setFocusedDay(current);
    setMonth(monthStart(new Date(`${current}T00:00:00Z`)));
    setHour(parsed?.slice(11, 13) || "09");
    setMinute(parsed?.slice(14, 16) || "00");
    setOpen(true);
  }

  function commit(day: string) {
    choose(includeTime ? `${day} ${hour}:${minute}` : day);
    setOpen(false);
    requestAnimationFrame(() => inputRef.current?.dispatchEvent(new Event("input", { bubbles: true })));
  }

  function moveFocus(date: Date) {
    const key = dayKey(date);
    if (rangeMessage(key)) return;
    setFocusedDay(key);
    setMonth(monthStart(date));
    requestAnimationFrame(() => document.getElementById(`${id}-${key}`)?.focus());
  }

  function showMonth(delta: number) {
    const next = monthStart(month, delta);
    const first = dayKey(next);
    setMonth(next);
    setFocusedDay(min && first < min ? min : first);
  }

  const firstWeekday = (month.getUTCDay() + 6) % 7;
  const first = addDays(month, -firstWeekday);
  const numDays = addDays(monthStart(month, 1), -1).getUTCDate();
  const days = Array.from({ length: Math.ceil((firstWeekday + numDays) / 7) * 7 }, (_, i) => addDays(first, i));
  const outsideFormError = blurred && !inputRef.current?.form ? message(draft) : "";

  return <div className="date-field" data-field>
    <label className="field-label" htmlFor={id}>{label}</label>
    <div className="date-field-control">
      <input id={id} className="field-input" ref={inputRef} type="text" dir="ltr" name={name}
        autoComplete="off" spellCheck={false} value={draft} required={required} placeholder={format}
        onBlur={() => setBlurred(true)} onInput={event => event.currentTarget.setCustomValidity(message(event.currentTarget.value))}
        onChange={event => choose(event.target.value)}
        aria-describedby={outsideFormError ? `${id}-error` : undefined} aria-invalid={outsideFormError ? true : undefined} />
      <button type="button" ref={triggerRef} className="date-trigger" aria-label={`Open calendar for ${label}`}
        aria-haspopup="dialog" aria-expanded={open} onClick={showCalendar}><CalendarDays size={17} aria-hidden /></button>
    </div>
    {outsideFormError && <span className="field-error" id={`${id}-error`}>{outsideFormError}</span>}
    <Dialog open={open} onOpenChange={setOpen} title={label} description={includeTime ? "Choose a date and a time (24-hour clock)." : "Choose a date."}
      className="date-dialog" onOpenAutoFocus={event => {
        const day = document.getElementById(`${id}-${focusedDay}`);
        if (day && !day.matches(":disabled")) { event.preventDefault(); day.focus(); }
      }} onCloseAutoFocus={event => { event.preventDefault(); triggerRef.current?.focus(); }}>
      <div className="calendar-nav">
        <button type="button" aria-label="Previous month" disabled={Boolean(min && dayKey(addDays(month, -1)) < min)}
          onClick={() => showMonth(-1)}><ChevronLeft size={19} /></button>
        <strong aria-live="polite">{monthLabel.format(month)}</strong>
        <button type="button" aria-label="Next month" disabled={Boolean(max && dayKey(monthStart(month, 1)) > max)}
          onClick={() => showMonth(1)}><ChevronRight size={19} /></button>
      </div>
      <div className="calendar-grid">
        {weekdayNames.map(day => <span key={day} className="calendar-weekday">{day}</span>)}
        {days.map(date => {
          const key = dayKey(date);
          const outside = date.getUTCMonth() !== month.getUTCMonth();
          return <button id={`${id}-${key}`} type="button" className="calendar-day" key={key}
            data-outside={outside} aria-label={dayLabel.format(date)} aria-pressed={selection === key}
            tabIndex={key === focusedDay ? 0 : -1} onFocus={() => setFocusedDay(key)}
            disabled={Boolean(rangeMessage(key))} onClick={() => { setSelection(key); if (!includeTime) commit(key); }}
            onKeyDown={event => {
              const daysByKey: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
              if (event.key in daysByKey) { event.preventDefault(); moveFocus(addDays(date, daysByKey[event.key])); }
            }}>{date.getUTCDate()}</button>;
        })}
      </div>
      {includeTime && <div className="calendar-time">
        <Clock3 size={18} aria-hidden />
        <label className="sr-only" htmlFor={`${id}-hour`}>Hour</label>
        <select className="field-select" id={`${id}-hour`} value={hour} onChange={e => setHour(e.target.value)}>
          {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")).map(option => <option key={option}>{option}</option>)}
        </select>
        <span>:</span>
        <label className="sr-only" htmlFor={`${id}-minute`}>Minute</label>
        <select className="field-select" id={`${id}-minute`} value={minute} onChange={e => setMinute(e.target.value)}>
          {Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0")).map(option => <option key={option}>{option}</option>)}
        </select>
        <Button type="button" size="sm" disabled={!selection || Boolean(rangeMessage(selection))} onClick={() => commit(selection)}>Apply</Button>
      </div>}
    </Dialog>
  </div>;
}
