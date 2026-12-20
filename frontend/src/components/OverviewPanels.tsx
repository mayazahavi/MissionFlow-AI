import { AlertTriangle, ArrowRight, BarChart3, Blocks, Box, CalendarClock, Check, ChevronDown, ChevronRight, CircleAlert, ClipboardCheck, Clock, DoorClosed, FlaskConical, History, RadioTower, UsersRound, Zap, type LucideIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";

import { incidentStage, incidentStatusLabel, incidentTitle, plansNeedRefresh } from "../lib/incidentDisplay";
import { approvedOutages, eventDay, overviewReadinessChecks, type ScheduledActivity } from "../lib/overviewData";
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
  const checks = overviewReadinessChecks(snapshot, roomCount, activityCount, scheduledCount);
  const completed = checks.filter(item => item.done).length;
  const next = checks.find(item => !item.done);

  return <section className="surface-card overview-panel overview-readiness" aria-labelledby="overview-readiness-title">
    <WorkspaceSectionTitle title="Event readiness" id="overview-readiness-title" icon={ClipboardCheck} />
    <div className="overview-readiness-body">
      <div className="overview-chart-layout">
        <OverviewRing value={completed} total={checks.length} label="Readiness" display={`${Math.round(completed / checks.length * 100)}%`} />
        <div className="overview-readiness-score"><span><strong>{completed}</strong> / {checks.length} checks complete</span>
        {event.status === "READY" && validation.feasible && <span className="overview-ready"><Check size={14} aria-hidden />Ready to activate</span>}
        <div className="overview-readiness-progress" aria-hidden="true">
          {checks.map(check => <span key={check.label} data-complete={check.done} />)}
        </div>
        {next && <Link className="text-link overview-panel-link" to={`${root}/${next.path}`}>{next.action}<ArrowRight size={15} aria-hidden /></Link>}
        </div>
      </div>
      <div className="overview-readiness-footer">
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

function OverviewRing({ value, total, label, display, tone = "readiness" }: {
  value: number; total: number; label: string; display: string; tone?: "readiness" | "schedule";
}) {
  const fraction = total > 0 ? value / total * 100 : 0;
  return <div className="overview-ring" data-tone={tone} data-empty={!total} style={{ "--ring-value": `${fraction}%` } as CSSProperties} aria-hidden="true">
    <div><strong>{display}</strong><span>{label}</span></div>
  </div>;
}

export function OverviewScheduleStatus({ activityCount, scheduledCount, root }: { activityCount: number; scheduledCount: number; root: string }) {
  return <section className="surface-card overview-panel overview-schedule-status" aria-labelledby="overview-schedule-status-title">
    <WorkspaceSectionTitle title="Schedule status" id="overview-schedule-status-title" icon={CalendarClock}
      action={<Link className="text-link overview-panel-link" to={`${root}/schedule`}>View schedule <ArrowRight size={14} aria-hidden /></Link>} />
    <div className="overview-chart-layout">
      <OverviewRing value={scheduledCount} total={activityCount} label={activityCount === 1 ? "Activity" : "Activities"} display={String(activityCount)} tone="schedule" />
      <dl className="overview-chart-legend">
        <div data-tone="teal"><dt>Scheduled</dt><dd>{scheduledCount}</dd></div>
        <div data-tone="violet"><dt>Unscheduled</dt><dd>{activityCount - scheduledCount}</dd></div>
      </dl>
    </div>
  </section>;
}

export function OverviewResourceSetup({ resources, root }: { resources: Resource[]; root: string }) {
  const categories = [
    { label: "Rooms", kind: "ROOM", icon: DoorClosed, tone: "teal" },
    { label: "Staff", kind: "STAFF", icon: UsersRound, tone: "blue" },
    { label: "Equipment", kind: "EQUIPMENT", icon: Box, tone: "violet" },
  ] as const;
  const counts = categories.map(category => ({ ...category, count: resources.filter(resource => resource.kind === category.kind).length }));
  const scale = Math.max(1, ...counts.map(category => category.count));
  return <section className="surface-card overview-panel overview-resources" aria-labelledby="overview-resources-title">
    <WorkspaceSectionTitle title="Resource setup" id="overview-resources-title" icon={BarChart3}
      action={<Link className="text-link overview-panel-link" to={`${root}/resources`}>View resources <ArrowRight size={14} aria-hidden /></Link>} />
    <dl className="overview-resource-chart">
      {counts.map(({ label, icon: Icon, tone, count }) => <div key={label} data-tone={tone}>
        <dt><Icon size={15} aria-hidden />{label}</dt><dd><span className="overview-bar-track" aria-hidden="true"><span style={{ width: `${count / scale * 100}%` }} /></span><strong>{count}</strong></dd>
      </div>)}
    </dl>
  </section>;
}

export function OverviewQuickActions({ root, showSimulation }: { root: string; showSimulation: boolean }) {
  const links = [
    { label: "Open schedule", path: "schedule", Icon: CalendarClock, tone: "teal" },
    { label: "Open resources", path: "resources", Icon: Blocks, tone: "blue" },
    ...(showSimulation ? [{ label: "Run simulation", path: "simulations", Icon: FlaskConical, tone: "violet" }] : []),
    { label: "View history", path: "history", Icon: History, tone: "neutral" },
  ];
  return <section className="surface-card overview-panel overview-quick-actions" aria-labelledby="overview-quick-title">
    <WorkspaceSectionTitle title="Quick actions" id="overview-quick-title" icon={Zap} />
    <div className="overview-quick-grid">{links.map(({ label, path, Icon, tone }) => <Link key={path} to={`${root}/${path}`} data-tone={tone}>
      <Icon size={16} aria-hidden /><span>{label}</span><ChevronRight size={15} aria-hidden />
    </Link>)}</div>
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
