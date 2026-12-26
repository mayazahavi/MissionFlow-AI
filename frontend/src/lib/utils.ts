import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const formats = {
  time: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  date: { weekday: "short", month: "short", day: "numeric" },
  range: { weekday: "short", month: "short", day: "numeric", year: "numeric" },
  local: { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
} as const;
const locales = { time: "en-GB", date: "en", range: "en-US", local: "en-CA" };
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(kind: keyof typeof formats, timeZone: string) {
  const key = `${kind}:${timeZone}`;
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locales[kind], { ...formats[kind], timeZone });
    // Bound the cache even when switching between many event time zones.
    if (formatters.size >= 64) formatters.clear();
    formatters.set(key, format);
  }
  return format;
}

export function formatTime(value: string, timeZone = "UTC") {
  return formatter("time", timeZone).format(new Date(value));
}

export function formatDate(value: string, timeZone = "UTC") {
  return formatter("date", timeZone).format(new Date(value));
}

export function formatDateRange(start: string, end: string, timeZone: string) {
  return formatter("range", timeZone).formatRange(new Date(start), new Date(end));
}

export function initials(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}


export function localInput(value: string | null | undefined, timeZone: string) {
  if (!value) return "";
  const parts = localParts(new Date(value), timeZone);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function localDayStart(day: string, timeZone: string) {
  const estimate = Date.parse(`${day}T00:00:00Z`);
  let low = estimate - 36 * 3_600_000;
  let high = estimate + 36 * 3_600_000;
  while (low < high) {
    const midpoint = Math.floor((low + high) / 2);
    if (localInput(new Date(midpoint).toISOString(), timeZone).slice(0, 10) < day) low = midpoint + 1;
    else high = midpoint;
  }
  return low;
}

function localParts(value: Date, timeZone: string) {
  return Object.fromEntries(formatter("local", timeZone).formatToParts(value).map(part => [part.type, part.value]));
}

export function timezoneISO(value: string, timeZone: string) {
  value = value.trim().replace(" ", "T");
  if (!value) throw new Error("Enter a date and time.");
  const wall = Number(new Date(`${value}Z`));
  if (!Number.isFinite(wall)) throw new Error("Enter a valid date and time.");
  const candidates = new Set<number>();
  for (const hours of [-36, 0, 36]) {
    const probe = wall + hours * 3_600_000;
    const offset = Number(new Date(`${localInput(new Date(probe).toISOString(), timeZone)}Z`)) - probe;
    const utc = wall - offset;
    if (localInput(new Date(utc).toISOString(), timeZone) === value) candidates.add(utc);
  }
  if (candidates.size !== 1) throw new Error("This local time is ambiguous or unavailable because of a clock change. Select another time.");
  return new Date([...candidates][0]).toISOString();
}

export function splitList(text: string) {
  return text.split(",").map(value => value.trim()).filter(Boolean);
}
