import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CalendarDays, Layers3, MapPin, Plus, Search, Settings, Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { EmptyState, ErrorState } from "../components/Feedback";
import { StatusBadge } from "../components/StatusBadge";
import { WorkspaceBanner } from "../components/WorkspaceUI";
import { useAuth } from "../features/auth/AuthContext";
import { ActionHint } from "../components/ui/ActionHint";
import { firstEvent, portfolio, viewerPortfolio } from "../features/guidance/guides";
import { Shell } from "../layouts/WorkspaceLayout";
import { api } from "../lib/api";
import { eventCover } from "../lib/eventCover";
import type { EventSummary } from "../lib/types";
import "./portfolio.css";

const states = ["All", "Draft", "Ready", "Live", "Completed", "Archived"];
const number = new Intl.NumberFormat("en");

function EventCard({ event }: { event: EventSummary }) {
  const date = new Intl.DateTimeFormat("en-US", { timeZone: event.timezone, weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const period = date.formatRange(new Date(event.starts_at), new Date(event.ends_at));
  const titleId = `portfolio-event-${event.id}`;
  const workspace = `/events/${event.id}`;

  return <article className="event-card" aria-labelledby={titleId}>
    <figure className="event-cover">
      <img src={eventCover(event)} alt="" loading="lazy" decoding="async" />
      <figcaption>Illustrative cover</figcaption>
    </figure>
    <div className="event-card-content">
      <h2 id={titleId} dir="auto">{event.name}</h2>
      <ul className="event-meta">
        <li><CalendarDays size={16} aria-hidden /><span>{period}</span></li>
        <li><MapPin size={16} aria-hidden /><span dir="auto">{event.venues[0]?.name || "Venue to be set"}</span></li>
      </ul>
      <ul className="event-facts">
        <li><Layers3 size={15} aria-hidden />{number.format(event.activity_count)} {event.activity_count === 1 ? "activity" : "activities"}</li>
        {event.expected_attendance !== null && <li><Users size={15} aria-hidden />{number.format(event.expected_attendance)} expected attendees</li>}
      </ul>
    </div>
    <div className="event-card-actions">
      <StatusBadge status={event.status} />
      <div className="event-card-links">
        <ActionHint text="See the event’s readiness, schedule and open incidents.">
          <Link className="event-open" to={`${workspace}/overview`}>Open event<ArrowUpRight size={16} aria-hidden /></Link>
        </ActionHint>
        <ActionHint text="View event details and status.">
          <Link className="icon-link" aria-label={`Settings for ${event.name}`} to={`${workspace}/settings`}><Settings size={17} aria-hidden /></Link>
        </ActionHint>
      </div>
    </div>
  </article>;
}

export function AppHomePage() {
  const canManage = useAuth().user?.role === "MANAGER";
  const [status, setStatus] = useState("All");
  const [search, setSearch] = useState("");
  const query = useQuery({
    queryKey: ["events"], queryFn: api.events,
    refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const events = query.data ?? [];
  const term = search.trim().toLocaleLowerCase();
  const visible = events.filter(event => (status === "All" || status.toUpperCase() === event.status) &&
    [event.name, event.venues[0]?.name].some(value => value?.toLocaleLowerCase().includes(term)));
  return <Shell>
    <WorkspaceBanner icon={CalendarDays} title="My Events" guide={!canManage ? viewerPortfolio : events.length ? portfolio : firstEvent}
      action={canManage && <ActionHint text="Start a draft manually or with AI.">
        <Link className="action-link" to="/events/new"><Plus size={18} aria-hidden />New event</Link>
      </ActionHint>} />
    {query.isLoading ? <div className="portfolio-list" role="status" aria-label="Loading events">{[1,2,3].map(i => <div key={i} className="skeleton portfolio-skeleton" />)}</div> :
      query.isError ? <ErrorState message={query.error.message} onRetry={() => query.refetch()} /> :
      !events.length ? <div className="portfolio-empty"><div><CalendarDays size={36} aria-hidden /><h2>{canManage ? "Your first event starts here" : "No events available"}</h2>
        {canManage && <><p>Create an event, add rooms and activities, and build a schedule around your team’s resources.</p>
        <Link className="action-link" to="/events/new"><Plus size={18} />Create your first event</Link></>}</div>
        <figure><img src="/imagery/summit-stage.jpg" alt="" /><figcaption className="image-caption">Illustrative conference image</figcaption></figure>
      </div> : <>
        <div className="portfolio-controls">
          <div className="portfolio-filters" role="group" aria-label="Event status">{states.map(item => <button key={item} type="button" aria-pressed={item === status} onClick={() => setStatus(item)}>{item} <span>{item === "All" ? events.length : events.filter(event => event.status === item.toUpperCase()).length}</span></button>)}</div>
          <label className="search-input"><Search size={17} aria-hidden /><input aria-label="Search events" placeholder="Search events" value={search} onChange={event => setSearch(event.target.value)} /></label>
        </div>
        {!visible.length && <EmptyState title="No matching events" message="Clear the search or choose another status." />}
        <div className="portfolio-list">{visible.map(event => <EventCard event={event} key={event.id} />)}</div>
      </>}
  </Shell>;
}
