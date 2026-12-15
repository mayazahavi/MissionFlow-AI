import * as Dialog from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { Blocks, CalendarDays, CalendarRange, ChevronDown, CircleGauge, FlaskConical, History, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Plus, RadioTower, Settings, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";

import { ErrorState, LoadingState } from "../components/Feedback";
import { Logo } from "../components/Logo";
import { StatusBadge } from "../components/StatusBadge";
import { Crumb } from "../components/WorkspaceUI";
import { Button } from "../components/ui/Button";
import { useAuth } from "../features/auth/AuthContext";
import { api, ApiError } from "../lib/api";
import type { EventSummary } from "../lib/types";
import { initials } from "../lib/utils";
import "./event-workspace.css";

const nav = [
  ["overview", "Overview", CircleGauge], ["schedule", "Schedule", CalendarRange],
  ["resources", "Resources", Blocks], ["incidents", "Incidents", RadioTower],
  ["simulations", "Simulations", FlaskConical], ["history", "History", History],
  ["settings", "Settings", Settings],
] as const;

export function Shell({ event, children }: { event?: EventSummary; children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const section = nav.find(([path]) => path === location.pathname.split("/")[3])?.[1];
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [compact, setCompact] = useState(() => localStorage.getItem("missionflow-sidebar-compact") === "true");
  const desktopToggle = useRef<HTMLButtonElement>(null);
  const returnFocusTo = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => { window.scrollTo({ top: 0, left: 0, behavior: "instant" }); }, [location.pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const exitMobile = () => {
      if (desktop.matches) {
        returnFocusTo.current = desktopToggle.current;
        setMenuOpen(false);
      }
    };
    desktop.addEventListener("change", exitMobile);
    return () => desktop.removeEventListener("change", exitMobile);
  }, [menuOpen]);
  const events = useQuery({ queryKey: ["events"], queryFn: api.events, enabled: Boolean(event) });

  const closeMenu = () => setMenuOpen(false);

  function sidebarContent(mobile = false) {
    return <>
      <div className="workspace-brand">
        {mobile && <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close navigation"><X size={20} /></Button></Dialog.Close>}
        <Logo to="/events" onClick={() => closeMenu()} />
      </div>
      <div className="workspace-sidebar-content">
      <nav className="workspace-nav" aria-label="Portfolio">
        <NavLink to="/events" end title="My Events" aria-label="My Events" onClick={() => closeMenu()}><CalendarDays size={18} aria-hidden /><span>My Events</span></NavLink>
        {user?.role === "MANAGER" && <NavLink to="/events/new" title="Create Event" aria-label="Create Event" onClick={() => closeMenu()}><Plus size={18} aria-hidden /><span>Create Event</span></NavLink>}
      </nav>
      {event && <>
        <label className="event-picker"><span>Event workspace</span>
          <div><CalendarDays className="compact-switch-icon" size={17} aria-hidden />
            <select value={event.id} title="Switch event" onChange={change => {
            closeMenu();
            navigate(change.target.value ? `/events/${change.target.value}/overview` : "/events");
          }} aria-label="Switch event">
            <option value="">My Events</option>
            {!events.data?.some(row => row.id === event.id) && <option value={event.id}>{event.name}</option>}
            {events.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select><ChevronDown className="select-chevron" size={15} aria-hidden /></div>
        </label>
        <nav className="workspace-nav workspace-nav-items" aria-label="Event workspace">
          {nav.map(([path, label, Icon]) => <NavLink key={path} title={label} aria-label={label} to={`/events/${event.id}/${path}`} onClick={() => closeMenu()}><Icon size={18} aria-hidden /><span>{label}</span></NavLink>)}
        </nav>
      </>}
      </div>
      <div className="sidebar-account">
        <span className="account-avatar">{initials(user?.full_name ?? "User")}</span>
        <div className="min-w-0 flex-1"><strong className="block truncate">{user?.full_name}</strong><span className="truncate block">{user?.email}</span></div>
        <button type="button" title="Sign out" onClick={() => { logout(); toast.success("Signed out"); }} aria-label="Sign out"><LogOut size={17} /></button>
      </div>
    </>;
  }

  return <Dialog.Root open={menuOpen} onOpenChange={setMenuOpen}>
    <div className="app-root workspace-shell" data-compact={compact}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <aside id="workspace-navigation" className="workspace-sidebar" aria-label="Workspace navigation">{sidebarContent()}</aside>
    <Dialog.Portal>
      <Dialog.Overlay className="nav-overlay" />
      <Dialog.Content className="workspace-sidebar workspace-mobile-sidebar" aria-describedby={undefined}
        onCloseAutoFocus={event => {
          if (!returnFocusTo.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
          returnFocusTo.current = null;
        }}>
        <Dialog.Title className="sr-only">Workspace navigation</Dialog.Title>
        {sidebarContent(true)}
      </Dialog.Content>
    </Dialog.Portal>
    <div className="workspace-main">
      <header className="workspace-topbar">
        <div className="flex min-w-0 items-center gap-3">
          <Dialog.Trigger asChild><Button variant="ghost" size="icon" className="mobile-nav-trigger" aria-label="Open navigation"><Menu size={20} /></Button></Dialog.Trigger>
          <Button ref={desktopToggle} variant="secondary" size="icon" className="desktop-nav-toggle" onClick={() => { localStorage.setItem("missionflow-sidebar-compact", String(!compact)); setCompact(!compact); }} title={compact ? "Expand navigation" : "Collapse navigation"} aria-label={compact ? "Expand navigation" : "Collapse navigation"} aria-controls="workspace-navigation" aria-expanded={!compact}>{compact ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</Button>
          <nav aria-label="Breadcrumb" className="workspace-breadcrumb">
            <Link to="/events" className="text-link whitespace-nowrap">My Events</Link>
            {event && <Crumb><Link className="truncate" to={`/events/${event.id}/overview`}>{event.name}</Link></Crumb>}
            {section && <Crumb><span className="truncate" aria-current="page">{section}</span></Crumb>}
          </nav>
        </div>
        <div className="flex items-center">{event && <StatusBadge status={event.status} />}</div>
      </header>
      <main className="workspace-content" id="main-content">{children}</main>
    </div>
  </div></Dialog.Root>;
}

export function WorkspaceLayout() {
  const { eventId = "" } = useParams();
  const snapshot = useQuery({ queryKey: ["snapshot", eventId], queryFn: () => api.snapshot(eventId) });
  if (snapshot.isLoading) return <Shell><LoadingState label="Loading your event" /></Shell>;
  const accessLost = snapshot.error instanceof ApiError && [401, 403, 404].includes(snapshot.error.status);
  if (!snapshot.data || accessLost) return <Shell><ErrorState message={snapshot.error?.message ?? "Event unavailable"} onRetry={() => snapshot.refetch()} /></Shell>;
  return <Shell event={snapshot.data.event}><div className="event-workspace">
    {snapshot.isRefetchError && <div className="workspace-context-note" role="status">
      Event data could not be refreshed. The last loaded version is shown. <button type="button" className="text-link" onClick={() => void snapshot.refetch()}>Retry event refresh</button>
    </div>}
    <Outlet key={eventId} context={{ snapshot: snapshot.data, refetch: snapshot.refetch }} />
  </div></Shell>;
}
