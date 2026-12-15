import { AlertTriangle, ArrowRight, CalendarClock, Check, ChevronDown, ChevronRight, CircleAlert, ClipboardCheck, Clock, DoorClosed, RadioTower, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";

import { incidentStage, incidentStatusLabel, incidentTitle, plansNeedRefresh } from "../lib/incidentDisplay";
import { approvedOutages, eventDay, type ScheduledActivity } from "../lib/overviewData";
import { scheduleIssues } from "../lib/scheduleIssues";
import type { EventSnapshot, EventSummary, Incident, Resource } from "../lib/types";
import { formatDate, formatTime } from "../lib/utils";
import { WorkspaceSectionTitle } from "./WorkspaceUI";

const incidentLabels: Partial<Record<Incident["status"], string>> = {
  NEEDS_CLARIFICATION: "Needs more details",
  ANALYZING: "Analyzing report",
  INTERPRETING: "Analyzing report",
  CONFIRMED: "Facts confirmed",
  GENERATING: "Preparing recovery plans",
  OPTIONS_READY: "Review recovery plans",
  NO_FEASIBLE_SOLUTION: "No feasible recovery plan",
};
const stagePriority = { ready: 0, review: 1, working: 2, resolved: 3, cancelled: 3 };

type AttentionItem = {
  title: string; detail: string; to: string; Icon: LucideIcon; tone: "critical" | "caution" | "neutral";
};

export function OverviewAttention({ snapshot, openIncidents, now, remaining, loading, error, retry }: {
  snapshot: EventSnapshot; openIncidents?: Incident[]; now: number; remaining: number; loading: boolean; error: boolean; retry: () => void;
}) {
  const { event, validation, resources } = snapshot;
  const root = `/events/${event.id}`;
  const issues = scheduleIssues(validation.violations);
  const blockers = [...issues.conflict, ...issues.validation, ...issues.resources];
  const incident = openIncidents?.map(report => ({ report, stage: incidentStage(report, event.version, now) }))
    .sort((a, b) => stagePriority[a.stage] - stagePriority[b.stage] || Date.parse(b.report.updated_at) - Date.parse(a.report.updated_at))[0];
  const windowStart = event.status === "LIVE" ? Math.max(now, Date.parse(event.starts_at)) : Date.parse(event.starts_at);
  const windowEnd = Date.parse(event.ends_at);
  const outages = windowStart < windowEnd ? approvedOutages(resources.filter(resource => resource.is_active), windowStart, windowEnd) : [];
  const outage = outages[0];
  const rows: AttentionItem[] = [];

  if (blockers.length) {
    const first = blockers[0];
    const activityId = blockers.length === 1 && first.activity_ids.length === 1 ? first.activity_ids[0] : undefined;
    rows.push({ title: `${blockers.length} schedule ${blockers.length === 1 ? "issue" : "issues"}`,
      detail: "Review schedule checks", to: `${root}/schedule${activityId ? `?activity=${activityId}` : ""}`, Icon: CircleAlert, tone: "critical" });
  } else if (remaining) {
    rows.push({ title: `${remaining} ${remaining === 1 ? "activity needs" : "activities need"} scheduling`,
      detail: "Assign times and rooms", to: `${root}/schedule`, Icon: CalendarClock, tone: "caution" });
  }
  if (incident) {
    const { report, stage } = incident;
    const detail = plansNeedRefresh(report, event.version, now) ? "Plans need refresh" :
      incidentStatusLabel(report) ?? incidentLabels[report.status] ?? "Review incident";
    rows.push({ title: incidentTitle(report, snapshot), detail, to: `${root}/incidents/${report.id}${stage === "ready" ? "/plans" : ""}`,
      Icon: RadioTower, tone: stage === "working" ? "neutral" : "caution" });
  }
  if (outage) {
    const starts = new Date(outage.starts).toISOString();
    const ends = new Date(outage.ends).toISOString();
    const range = eventDay(outage.starts, event.timezone) === eventDay(outage.ends, event.timezone) ?
      `${formatDate(starts, event.timezone)} · ${formatTime(starts, event.timezone)}–${formatTime(ends, event.timezone)}` :
      `${formatDate(starts, event.timezone)} ${formatTime(starts, event.timezone)} – ${formatDate(ends, event.timezone)} ${formatTime(ends, event.timezone)}`;
    rows.push({ title: outages.length === 1 ? `${outage.resource.name} unavailable` : `${outages.length} resource outage windows`,
      detail: outages.length === 1 ? range : "Review affected resources",
      to: `${root}/resources${outages.length === 1 ? `?resource=${outage.resource.id}` : ""}`, Icon: DoorClosed, tone: "caution" });
  }

  return <section className="surface-card overview-panel overview-attention" aria-labelledby="overview-attention-title" data-alert={rows[0]?.tone}>
    <WorkspaceSectionTitle id="overview-attention-title" title="Needs attention" icon={AlertTriangle} />
    {rows.length > 0 && <ul className="overview-queue">
      {rows.map(({ title, detail, to, Icon, tone }) => <li key={to}>
        <Link className="overview-queue-row" to={to} data-tone={tone}>
          <span className="overview-row-icon"><Icon size={16} aria-hidden /></span>
          <span className="overview-queue-copy"><strong dir="auto">{title}</strong><span>{detail}</span></span>
          <ChevronRight size={17} className="overview-row-arrow" aria-hidden />
        </Link>
      </li>)}
    </ul>}
    {loading ? <p className="overview-muted overview-queue-message" role="status">Loading incidents…</p> : error ?
      <p className="overview-muted overview-queue-message">{openIncidents ? "Incident status could not be refreshed." : "Incidents unavailable."} <button className="text-link" onClick={retry}>Retry</button></p> :
        !rows.length && <div className="overview-clear"><Check size={17} aria-hidden /><span>No open incidents or scheduling issues</span></div>}
  </section>;
}

export function OverviewReadiness({ snapshot, roomCount, activityCount, scheduledCount }: {
  snapshot: EventSnapshot; roomCount: number; activityCount: number; scheduledCount: number;
}) {
  const { event, validation } = snapshot;
  const root = `/events/${event.id}`;
  const checks = [
    { label: "Event details", action: "Edit event details", done: Boolean(event.name && event.starts_at && event.ends_at), path: "settings" },
    { label: "Rooms configured", action: "Configure rooms", done: roomCount > 0, path: "resources" },
    { label: "Activities defined", action: "Add activities", done: activityCount > 0, path: "schedule" },
    { label: "Times and rooms assigned", action: "Assign times and rooms", done: activityCount > 0 && scheduledCount === activityCount, path: "schedule" },
    { label: "Required staff and equipment assigned", action: "Review required assignments",
      done: activityCount > 0 && scheduledCount === activityCount && !validation.violations.some(issue => ["UNASSIGNED_STAFF", "UNASSIGNED_EQUIPMENT", "REQUIRED_ROLE_MISSING", "REQUIRED_CAPABILITY_MISSING"].includes(issue.code)), path: "schedule" },
    { label: "Schedule validated", action: "Validate schedule", done: event.status === "READY" && validation.feasible, path: "schedule" },
  ];
  const completed = checks.filter(item => item.done).length;
  const next = checks.find(item => !item.done);

  return <section className="surface-card overview-panel overview-readiness" aria-labelledby="overview-readiness-title">
    <WorkspaceSectionTitle title="Event readiness" id="overview-readiness-title" icon={ClipboardCheck} />
    <div className="overview-readiness-body">
      <div className="overview-readiness-score"><span><strong>{completed}</strong> / {checks.length} checks complete</span>
        {event.status === "READY" && validation.feasible && <span className="overview-ready"><Check size={14} aria-hidden />Ready to activate</span>}
      </div>
      <div className="overview-readiness-progress" aria-hidden="true">
        {checks.map(check => <span key={check.label} data-complete={check.done} />)}
      </div>
      <div className="overview-readiness-footer">
        {next && <Link className="text-link overview-panel-link" to={`${root}/${next.path}`}>{next.action}<ArrowRight size={15} aria-hidden /></Link>}
        <details className="overview-checklist">
          <summary>Setup checklist <ChevronDown size={15} aria-hidden /></summary>
          <ul>{checks.map(({ label, done, path }) => <li key={label}>
            <Link to={`${root}/${path}`} data-complete={done} aria-label={`${label}, ${done ? "complete" : "pending"}`}>
              {done ? <Check size={15} aria-hidden /> : <Clock size={15} aria-hidden />}{label}
            </Link>
          </li>)}</ul>
        </details>
      </div>
    </div>
  </section>;
}

export function OverviewLiveSchedule({ event, resources, scheduled, now }: {
  event: EventSummary; resources: Resource[]; scheduled: ScheduledActivity[]; now: number;
}) {
  const root = `/events/${event.id}/schedule`;
  const active = scheduled.filter(activity => Date.parse(activity.starts_at) <= now && Date.parse(activity.ends_at) > now);
  const upcoming = scheduled.filter(activity => Date.parse(activity.starts_at) > now);
  const today = eventDay(now, event.timezone);
  const slots = [{ label: "In progress", activities: active, extraLabel: "in progress" },
    { label: "Up next", activities: upcoming, extraLabel: "upcoming" }];

  return <section className="surface-card overview-panel overview-live" aria-labelledby="overview-live-title">
    <WorkspaceSectionTitle title="Live schedule" id="overview-live-title" icon={CalendarClock}
      action={<Link className="text-link overview-panel-link" to={root}>Schedule <ArrowRight size={15} aria-hidden /></Link>} />
    <dl className="overview-live-list">
      {slots.map(({ label, activities, extraLabel }) => {
        const [activity, ...remaining] = activities;
        const room = activity && resources.find(resource => resource.id === activity.room_id)?.name;
        return <div key={label}>
        <dt><span data-live={label === "In progress" && Boolean(activity)} />{label} <small aria-label={`${activities.length} ${activities.length === 1 ? "activity" : "activities"} ${extraLabel}`}>{activities.length}</small></dt>
        <dd>{activity ? <Link className="overview-live-session" to={`${root}?activity=${activity.id}`}>
          <strong dir="auto">{activity.title}</strong>
          <span>{eventDay(Date.parse(activity.starts_at), event.timezone) !== today && `${formatDate(activity.starts_at, event.timezone)} · `}
            <time dateTime={activity.starts_at}>{formatTime(activity.starts_at, event.timezone)}</time>–<time dateTime={activity.ends_at}>{formatTime(activity.ends_at, event.timezone)}</time>
            {room && <> · <bdi>{room}</bdi></>}
          </span>
        </Link> : <span className="overview-muted">{label === "In progress" ? "No activities in progress" : "No upcoming activities"}</span>}
          {remaining.length > 0 && <Link className="text-link overview-live-more" to={root}>+{remaining.length} more {extraLabel}</Link>}
        </dd>
        </div>;
      })}
    </dl>
  </section>;
}
