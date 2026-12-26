import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, ArrowUpRight, Blocks, CalendarDays, Check, ClipboardCheck, Clock, History, MapPin, Play, Plus, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { WorkspaceBanner } from "../components/WorkspaceUI";
import { useWorkspace } from "../features/events/WorkspaceContext";
import { ActionHint } from "../components/ui/ActionHint";
import { overview, readOnly } from "../features/guidance/guides";
import { api } from "../lib/api";
import { auditAction, auditSubject } from "../lib/auditDisplay";
import { eventCover } from "../lib/eventCover";
import { isOpenIncident } from "../lib/incidentDisplay";
import { eventDay, overviewReadinessChecks, scheduledActivities } from "../lib/overviewData";
import { formatDate, formatTime } from "../lib/utils";
import { OverviewAttention, OverviewLiveSchedule, OverviewQuickActions, OverviewReadiness, OverviewResourceSetup, OverviewScheduleStatus } from "../components/OverviewPanels";
import "./overview.css";

const number = new Intl.NumberFormat("en");

export function OverviewPage() {
  const { snapshot, refetch, canManage } = useWorkspace();
  const { event, activities, resources } = snapshot;
  const root = `/events/${event.id}`;
  const startDate = formatDate(event.starts_at, event.timezone);
  const sameDay = eventDay(Date.parse(event.starts_at), event.timezone) === eventDay(Date.parse(event.ends_at), event.timezone);
  const dates = sameDay ? startDate : `${startDate} – ${formatDate(event.ends_at, event.timezone)}`;
  const live = event.status === "LIVE";
  const planning = event.status === "DRAFT" || event.status === "READY";
  const operational = live || planning;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!operational) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (live && document.visibilityState === "visible") void refetch();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [live, operational, refetch]);
  const reports = useQuery({ queryKey: ["incidents", event.id], queryFn: () => api.incidents(event.id), refetchInterval: live ? 30_000 : false });
  const history = useQuery({ queryKey: ["history", event.id], queryFn: () => api.history(event.id), refetchInterval: live ? 30_000 : false });

  const activityCount = activities.filter(activity => activity.status !== "CANCELLED").length;
  const scheduled = scheduledActivities(activities);
  const activeResources = resources.filter(resource => resource.is_active);
  const roomCount = activeResources.filter(resource => resource.kind === "ROOM").length;
  const checks = overviewReadinessChecks(snapshot, roomCount, activityCount, scheduled.length);
  const completedChecks = checks.filter(check => check.done).length;
  const openIncidents = reports.data?.filter(isOpenIncident);
  const incidentCount = operational ? openIncidents?.length : reports.data?.filter(incident => incident.status === "RESOLVED").length;
  const facts = [
    { label: "Scheduled activities", count: number.format(scheduled.length), total: activityCount ? number.format(activityCount) : undefined,
      Icon: CalendarDays, path: "schedule", tone: "teal", hint: "See scheduled activities and any that still need an assignment." },
    { label: operational ? "Open incidents" : "Resolved incidents", count: incidentCount === undefined ? (reports.isError ? "—" : "…") : number.format(incidentCount),
      detail: reports.isError && incidentCount === undefined ? "Unavailable" : undefined,
      Icon: AlertTriangle, path: "incidents", tone: openIncidents?.length && operational ? "amber" : "neutral", hint: "Open the incident queue to check reports and recovery plans." },
    { label: "Active resources", count: number.format(activeResources.length), detail: `${number.format(roomCount)} ${roomCount === 1 ? "room" : "rooms"}`,
      Icon: Blocks, path: "resources", tone: "blue", hint: "See rooms, staff and equipment and check their availability." },
    ...(planning ? [{ label: "Readiness checks", count: String(completedChecks), total: String(checks.length), Icon: ClipboardCheck,
      path: checks.find(check => !check.done)?.path ?? "settings", tone: "violet",
      hint: completedChecks === checks.length ? "All checks complete. Review the event in Settings." : "Go to the next incomplete readiness check." }] : []),
  ];
  const latest = history.data?.[0];
  const latestSubject = latest && auditSubject(latest);

  return <div className="operations-overview">
    <WorkspaceBanner title={event.name} guide={operational && canManage ? overview : readOnly} icon={CalendarDays} cover={eventCover(event)} metadata={<>
      <span><CalendarDays size={14} aria-hidden />{dates}</span>
      {event.venues[0] && <span><MapPin size={14} aria-hidden /><span dir="auto">{event.venues[0].name}</span></span>}
      <span><Clock size={14} aria-hidden />{event.timezone}</span>
      {event.expected_attendance != null && <span><UsersRound size={14} aria-hidden />{number.format(event.expected_attendance)} expected</span>}
      <Link className="overview-plan-version" to={`${root}/settings`}>Plan v{event.version}</Link>
    </>}
      action={live && canManage ? <ActionHint text="Describe an actual delay or outage for this event.">
        <Link className="action-link" to={`${root}/incidents/report`}><Plus size={15} aria-hidden />Report incident</Link>
      </ActionHint> :
        planning && canManage ? <ActionHint text={event.status === "READY" ? "Open Settings to review the event before going live." : "Open Schedule to assign activities and check the plan."}>
        <Link className="action-link" to={`${root}/${event.status === "READY" ? "settings" : "schedule"}`}>
          {event.status === "READY" ? <><Play size={14} aria-hidden />Review activation</> : <>Continue planning<ArrowRight size={15} aria-hidden /></>}
        </Link></ActionHint> : undefined} />

    <ul className="overview-metrics" data-columns={facts.length} aria-label="Event counts">
      {facts.map(({ label, count, total, detail, Icon, path, tone, hint }) => <li key={label}>
        <ActionHint text={hint}>
        <Link className="overview-metric" to={`${root}/${path}`} data-tone={tone}>
          <span className="overview-metric-icon"><Icon size={19} aria-hidden /></span>
          <span className="overview-metric-copy">
            <span className="overview-metric-label">{label}</span>
            <span><strong>{count}</strong>{total && <span className="overview-metric-detail"> / {total}</span>}
              {detail && <span className="overview-metric-detail">{detail}</span>}</span>
          </span>
          <ArrowUpRight className="overview-metric-arrow" size={15} aria-hidden />
        </Link>
        </ActionHint>
      </li>)}
    </ul>

    <div className="overview-panels" data-operational={operational}>
      {operational && <OverviewAttention snapshot={snapshot} openIncidents={openIncidents} now={now} remaining={activityCount - scheduled.length}
        loading={reports.isLoading} error={reports.isError} retry={() => void reports.refetch()} />
      }
      {live ? <OverviewLiveSchedule event={event} resources={resources} scheduled={scheduled} now={now} /> : planning &&
        <OverviewReadiness snapshot={snapshot} roomCount={roomCount} activityCount={activityCount} scheduledCount={scheduled.length} />}
      <OverviewResourceSetup resources={activeResources} root={root} />
      <OverviewScheduleStatus activityCount={activityCount} scheduledCount={scheduled.length} root={root} />

    <section className="overview-update overview-panel surface-card" aria-labelledby="overview-update-title">
      <div className="overview-update-title"><span className="overview-update-icon"><History size={17} aria-hidden /></span><h2 id="overview-update-title">Latest change</h2></div>
      {latest ? <Link className="overview-update-entry" to={`${root}/history?audit=${latest.id}`}>
        <strong>{auditAction(latest)}</strong>{latestSubject && <span dir="auto">{latestSubject}</span>}
        <time dateTime={latest.created_at}>{formatDate(latest.created_at, event.timezone)} · {formatTime(latest.created_at, event.timezone)}</time>
      </Link> : <div className="overview-update-entry overview-muted">
        {history.isLoading ? <span role="status">Loading history…</span> : history.isError ? <>
          <span>History unavailable</span><button className="text-link" onClick={() => void history.refetch()}>Retry</button>
        </> : <span><Check size={14} aria-hidden />No changes recorded</span>}
      </div>}
      {latest && history.isRefetchError && <div className="overview-update-entry overview-muted" role="status">
        <span>Latest change could not be refreshed.</span><button className="text-link" onClick={() => void history.refetch()}>Retry history</button>
      </div>}
      <Link className="text-link overview-panel-link" to={`${root}/history`}>History <ArrowRight size={15} aria-hidden /></Link>
    </section>
      <OverviewQuickActions root={root} showSimulation={canManage && operational} />
    </div>
  </div>;
}
