import { CalendarRange, DoorOpen, Lock, ZoomIn } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { Activity, Resource } from "../lib/types";
import { formatTime, localInput } from "../lib/utils";

export type TimedActivity = Activity & { starts_at: string; ends_at: string; room_id: string };
const inlineLabelWidth = 92;
const captionWidth = 152;
const trackRowHeight = 64;
const captionRowHeight = 54;
const dayMinute = 60_000;

function timelineTicks(start: number, end: number, timeZone: string) {
  const span = Math.max(1, end - start);
  const minutes = span / dayMinute;
  const step = ([5, 10, 15, 20, 30, 60, 120, 180, 240, 360].find(value => value >= minutes / 7) ?? 360) * dayMinute;
  const zonedStart = localInput(new Date(start).toISOString(), timeZone);
  const localStart = Date.parse(`${zonedStart}Z`);
  const offset = localStart - Math.floor(start / dayMinute) * dayMinute;
  const firstTick = Math.ceil((start + offset) / step) * step - offset;
  const ticks = [{ time: start, position: 0 }];
  for (let time = firstTick; time < end; time += step) {
    const position = (time - start) * 100 / span;
    if (position > 7 && position < 93) ticks.push({ time, position });
  }
  return [...ticks, { time: end, position: 100 }];
}

function packActivities(items: TimedActivity[], start: number, end: number, pixels: number) {
  const span = Math.max(1, end - start);
  const tracks: number[] = [];
  const intervals = items.map(item => {
    const from = Math.max(start, Date.parse(item.starts_at));
    const until = Math.min(end, Date.parse(item.ends_at));
    return { item, from, until };
  }).filter(({ from, until }) => until > from)
    .sort((a, b) => a.from - b.from || a.until - b.until || a.item.id.localeCompare(b.item.id));

  const blocks = intervals.map(interval => {
    let row = tracks.findIndex(until => until <= interval.from);
    if (row === -1) row = tracks.length;
    tracks[row] = interval.until;
    const width = (interval.until - interval.from) * 100 / span;
    return { item: interval.item, row, left: (interval.from - start) * 100 / span, width, compact: width * pixels / 100 < inlineLabelWidth };
  });
  let height = 8;
  const positioned = tracks.flatMap((_, row) => {
    const top = height;
    const captionEnds: number[] = [];
    const rowBlocks = blocks.filter(block => block.row === row);
    const captionTop = rowBlocks.some(block => !block.compact) ? trackRowHeight : 20;
    const positionedBlocks = rowBlocks.map(block => {
      if (!block.compact) return { ...block, top, caption: null };
      const anchor = block.left * pixels / 100;
      const left = Math.min(anchor, Math.max(0, pixels - captionWidth));
      let band = captionEnds.findIndex(right => right + 6 <= left);
      if (band < 0) band = captionEnds.length;
      captionEnds[band] = left + captionWidth;
      return { ...block, top, caption: { left: left - anchor, top: captionTop + band * captionRowHeight } };
    });
    height += captionEnds.length ? Math.max(trackRowHeight, captionTop + captionEnds.length * captionRowHeight) : trackRowHeight;
    return positionedBlocks;
  });
  return { blocks: positioned, height: Math.max(trackRowHeight + 12, height + 4) };
}

export function RoomTimeline({ activities, rooms, start, end, timezone, conflicts, onSelect }: {
  activities: TimedActivity[];
  rooms: Resource[];
  start: number;
  end: number;
  timezone: string;
  conflicts: Set<string>;
  onSelect: (id: string) => void;
}) {
  const axisRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(660);
  const ticks = timelineTicks(start, end, timezone);

  useLayoutEffect(() => {
    if (!axisRef.current) return;
    const axis = axisRef.current;
    function measure() {
      if (axis.clientWidth > 0) setWidth(axis.clientWidth);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(axis);
    return () => observer.disconnect();
  }, []);

  return <section className="surface-card timeline-panel">
    <header className="timeline-toolbar">
      <div className="section-label"><CalendarRange size={18} aria-hidden /><h2 className="panel-heading">Room timeline</h2></div>
      <label className="timeline-zoom"><ZoomIn size={17} aria-hidden />Zoom
        <input type="range" min={1} max={2.5} step={0.25} value={zoom} onChange={e => setZoom(Number(e.target.value))} />
      </label>
    </header>
    <div className="schedule-scroll" tabIndex={0} role="region" aria-label="Scrollable room timeline">
      <div className="schedule-grid" style={{ width: `max(${680 * zoom}px, ${100 * zoom}%)` }}>
        <div className="schedule-axis"><strong>Room</strong><div className="schedule-time-axis" ref={axisRef}>
          {ticks.map(tick => <span key={tick.position} style={{ left: `${tick.position}%` }}>{formatTime(new Date(tick.time).toISOString(), timezone)}</span>)}
        </div></div>
        {rooms.map((room, index) => {
          const { blocks, height } = packActivities(activities.filter(item => item.room_id === room.id), start, end, width);
          return <div key={room.id} className="schedule-lane" data-room-tone={index % 3}>
            <div className="schedule-room"><span className="schedule-room-icon"><DoorOpen size={15} aria-hidden /></span>
              <div><strong title={room.name} dir="auto">{room.name}</strong>{room.capacity != null && <small>{room.capacity} seats</small>}</div>
            </div>
            <div className="schedule-track" style={{ minHeight: height }}>
              {ticks.slice(1, -1).map(tick => <span key={tick.position} className="schedule-gridline" style={{ left: `${tick.position}%` }} aria-hidden />)}
              {room.outages?.map(outage => {
                const from = Date.parse(outage.starts_at);
                const until = Math.min(Date.parse(outage.ends_at), outage.restored_at ? Date.parse(outage.restored_at) : Infinity);
                const left = Math.max(from, start), right = Math.min(until, end);
                return right > left && <span key={outage.incident_id} className="schedule-closure" style={{ left: `${(left - start) / (end - start) * 100}%`, width: `${(right - left) / (end - start) * 100}%` }}
                  title={`${room.name} unavailable ${formatTime(outage.starts_at, timezone)}–${formatTime(new Date(until).toISOString(), timezone)}`} />;
              })}
              {blocks.map(({ item, left, width: span, top, caption }) => {
                const time = `${formatTime(item.starts_at, timezone)}–${formatTime(item.ends_at, timezone)}`;
                const conflict = conflicts.has(item.id);
                return <button key={item.id} type="button" className="schedule-block" data-compact={Boolean(caption)}
                    data-conflict={conflict} data-tip-end={left > 50}
                    style={{ left: `${left}%`, width: `${span}%`, top }}
                    aria-label={`${item.title}, ${time}${item.locked ? ", locked" : ""}${conflict ? ", conflict" : ""}`}
                    onClick={() => onSelect(item.id)}>
                    <span className={caption ? "schedule-block-copy schedule-block-caption" : "schedule-block-copy"}
                      style={caption ? { ...caption, width: captionWidth } : undefined} aria-hidden="true">
                      <span>{item.locked && <Lock size={12} />}<strong dir="auto">{item.title}</strong></span>{" "}<small>{time}</small>
                    </span>
                    <span className="schedule-block-tooltip" aria-hidden="true"><strong dir="auto">{item.title}</strong><small>{time}</small></span>
                  </button>;
              })}
            </div>
          </div>;
        })}
      </div>
    </div>
    {!activities.length && <p className="timeline-empty">No scheduled activities match this day and filters.</p>}
    {rooms.some(room => room.outages?.some(outage => Date.parse(outage.starts_at) < end && Date.parse(outage.ends_at) > start)) && <p className="timeline-empty"><span className="schedule-closure-key" /> Approved room outage</p>}
  </section>;
}
