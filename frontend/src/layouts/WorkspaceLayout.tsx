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
import { ActionHint } from "../components/ui/ActionHint";
import { useAuth } from "../features/auth/AuthContext";
import { WorkspaceGuidance } from "../features/guidance/Guide";
import { api, ApiError } from "../lib/api";
import type { EventSummary } from "../lib/types";
import { initials } from "../lib/utils";
import "./event-workspace.css";

const nav = [
  ["overview", "Overview", CircleGauge, "Check event readiness and see what needs attention."],
  ["schedule", "Schedule", CalendarRange, "Place activities in rooms, check conflicts and preview an AI schedule."],
  ["resources", "Resources", Blocks, "Manage rooms, staff and equipment. Check availability and assignments."],
  ["incidents", "Incidents", RadioTower, "Report a disruption, review the facts and compare recovery plans."],
  ["simulations", "Simulations", FlaskConical, "Test a possible disruption without changing the event schedule."],
  ["history", "History", History, "See who changed the event, when and what changed."],
  ["settings", "Settings", Settings, "Edit event details or manage the event’s status."],
] as const;

export function Shell({ event, children }: { event?: EventSummary; children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const section = nav.find(([path]) => path === location.pathname.split("/")[3])?.[1];
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [guideSlot, setGuideSlot] = useState<HTMLDivElement | null>(null);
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
    function navigationLink(to: string, label: string, Icon: typeof CalendarDays, description: string) {
      const link = <NavLink key={to} to={to} end={to === "/events"} aria-label={label}
        aria-description={mobile ? description : undefined} onClick={closeMenu}>
        <Icon size={18} aria-hidden />
        <span>{label}{mobile && <small className="nav-description">{description}</small>}</span>
      </NavLink>;
      return mobile ? link : <ActionHint key={to} label={label} text={description} side="right">{link}</ActionHint>;
    }
    return <>
      <div className="workspace-brand">
        {mobile && <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close navigation"><X size={20} /></Button></Dialog.Close>}
        <Logo to="/events" onClick={() => closeMenu()} />
      </div>
      <div className="workspace-sidebar-content">
      <nav className="workspace-nav" aria-label="Portfolio">
        {navigationLink("/events", "My Events", CalendarDays, "Find an event by name, venue or status and open its workspace.")}
        {user?.role === "MANAGER" && navigationLink("/events/new", "Create Event", Plus, "Start with a blank form or describe your event to AI.")}
      </nav>
      {event && <>
        <label className="event-picker"><span>Event workspace</span>
          <div><CalendarDays className="compact-switch-icon" size={17} aria-hidden />
            <ActionHint text="Open another event’s overview or return to My Events." side="right">
            <select value={event.id} onChange={change => {
            closeMenu();
            navigate(change.target.value ? `/events/${change.target.value}/overview` : "/events");
          }} aria-label="Switch event">
            <option value="">My Events</option>
            {!events.data?.some(row => row.id === event.id) && <option value={event.id}>{event.name}</option>}
            {events.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></ActionHint><ChevronDown className="select-chevron" size={15} aria-hidden /></div>
        </label>
        <nav className="workspace-nav workspace-nav-items" aria-label="Event workspace">
          {nav.map(([path, label, Icon, description]) =>
            navigationLink(`/events/${event.id}/${path}`, label, Icon, description))}
        </nav>
      </>}
      </div>
      <div className="sidebar-account">
        <span className="account-avatar">{initials(user?.full_name ?? "User")}</span>
        <div className="min-w-0 flex-1"><strong className="block truncate">{user?.full_name}</strong><span className="truncate block">{user?.email}</span></div>
        <ActionHint label="Sign out" text="End your session on this tab." side="right">
          <button type="button" onClick={() => { logout(); toast.success("Signed out"); }} aria-label="Sign out"><LogOut size={17} /></button>
        </ActionHint>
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
          <Button ref={desktopToggle} variant="secondary" size="icon" className="desktop-nav-toggle"
            hint={compact ? "Show the name of each section." : "Show only icons to make more room for your event."}
            onClick={() => { localStorage.setItem("missionflow-sidebar-compact", String(!compact)); setCompact(!compact); }}
            aria-label={compact ? "Expand navigation" : "Collapse navigation"} aria-controls="workspace-navigation" aria-expanded={!compact}>
            {compact ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </Button>
          <nav aria-label="Breadcrumb" className="workspace-breadcrumb">
            <Link to="/events" className="text-link whitespace-nowrap">My Events</Link>
            {event && <Crumb><Link className="truncate" to={`/events/${event.id}/overview`}>{event.name}</Link></Crumb>}
            {section && <Crumb><span className="truncate" aria-current="page">{section}</span></Crumb>}
          </nav>
        </div>
        <div className="flex items-center">
          {event && <StatusBadge status={event.status} />}
          <div ref={setGuideSlot} className="workspace-guide-slot" />
        </div>
      </header>
      <main className="workspace-content" id="main-content">
        <WorkspaceGuidance key={`${user?.id}:${event?.id ?? "portfolio"}`} slot={guideSlot}
          event={event} canAsk={user?.role === "MANAGER"}>{children}</WorkspaceGuidance>
      </main>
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
