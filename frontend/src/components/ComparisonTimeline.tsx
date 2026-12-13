import { GitCompareArrows } from "lucide-react";

import type { ChangeDiff, EventSnapshot } from "../lib/types";
import { formatDate, formatTime, localInput } from "../lib/utils";

type Window = { resource_id: string; starts_at: string; ends_at: string; hypothetical: boolean; label?: string };
const sides = ["before", "after"] as const;

export function ComparisonTimeline({ diff, snapshot, windows = [] }: { diff: ChangeDiff[]; snapshot: EventSnapshot; windows?: Window[] }) {
  const { event, activities, resources } = snapshot;
  const start = Date.parse(event.starts_at), end = Date.parse(event.ends_at);
  if (!(start < end)) return null;
  const multiDay = localInput(event.starts_at, event.timezone).slice(0, 10) !== localInput(event.ends_at, event.timezone).slice(0, 10);
  const timeLabel = (value: string) => multiDay
    ? `${formatDate(value, event.timezone)} · ${formatTime(value, event.timezone)}`
    : formatTime(value, event.timezone);
  const percent = (time: number) => Math.min(100, Math.max(0, (time - start) / (end - start) * 100));
  function lane(side: string, label: string, room: string, from?: string, until?: string) {
    const hasRange = Boolean(from && until && Number.isFinite(Date.parse(from)) && Date.parse(from) < Date.parse(until));
    const left = hasRange && from ? percent(Date.parse(from)) : 0;
    const right = hasRange && until ? percent(Date.parse(until)) : 0;
    return <div key={side} className="comparison-lane" data-tone={side}>
      <div className="comparison-caption">
        <strong>{label}</strong>
        <span dir="auto">{room}</span>
        <span className="comparison-time">{hasRange && from && until ? `${timeLabel(from)} – ${timeLabel(until)}` : "Unscheduled"}</span>
      </div>
      <div className="comparison-track" aria-hidden="true">
        {right > left && <span className="comparison-bar" style={{ left: `${left}%`, width: `${right - left}%` }} />}
      </div>
      {hasRange && right <= left && <small className="muted">Outside event hours</small>}
    </div>;
  }
  const rows = diff.flatMap(item => {
    const activity = activities.find(row => row.id === item.activity_id);
    return activity && item.fields ? [{ activity, fields: item.fields, title: item.activity_title ?? activity.title }] : [];
  });
  if (!rows.length && !windows.length) return null;
  return <section className="comparison-timeline" aria-label="Schedule comparison">
    <header className="comparison-header"><div><GitCompareArrows size={19} aria-hidden /><h3>{rows.length ? "Before & after" : "Resource outages"}</h3></div><span>{event.timezone}</span></header>
    <div className="comparison-scale"><span>{timeLabel(event.starts_at)}</span><span>{timeLabel(event.ends_at)}</span></div>
    {rows.map(({ activity, fields, title }) => {
      const field = (key: string, side: typeof sides[number], saved: string | null) => {
        const value = fields[key] ? fields[key][side] : saved;
        return typeof value === "string" ? value : undefined;
      };
      return <div key={activity.id} className="comparison-entry">
        <div className="comparison-entry-title"><strong dir="auto">{title}</strong>
          {(fields.assignments || fields.assignment_resource_ids) && <span>Assignments updated</span>}</div>
        {sides.map(side => {
          const roomId = field("room_id", side, activity.room_id);
          const room = roomId ? resources.find(item => item.id === roomId)?.name ?? "Former room" : "Unassigned room";
          return lane(side, side === "before" ? "Before" : "After", room,
            field("starts_at", side, activity.starts_at), field("ends_at", side, activity.ends_at));
        })}
      </div>;
    })}
    {windows.map((window, index) => <div className="comparison-entry" key={`${window.resource_id}-${index}`}>
      {lane("outage", window.label ?? (window.hypothetical ? "What-if outage" : "Approved outage"),
        resources.find(row => row.id === window.resource_id)?.name ?? "Former resource", window.starts_at, window.ends_at)}
    </div>)}
  </section>;
}
