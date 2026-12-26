import {
  ArrowDown, ArrowRight, CalendarClock, CircleAlert, FileCheck2, FlaskConical,
  GitCompareArrows, ListChecks, MapPin, MessageSquareText, ShieldCheck,
} from "lucide-react";
import { Link } from "react-router-dom";

import { Logo } from "../components/Logo";
import { useAuth } from "../features/auth/AuthContext";
import { ActionHint } from "../components/ui/ActionHint";
import { GuideButton } from "../features/guidance/Guide";
import { welcome } from "../features/guidance/guides";

const capabilities = [
  { theme: "brief", icon: MessageSquareText, title: "AI Event Creator", detail: "Turn a brief into an event draft you can edit and approve." },
  { theme: "schedule", icon: CalendarClock, title: "Schedule Planner", detail: "Build a schedule around your rooms, people, and equipment." },
  { theme: "recovery", icon: CircleAlert, title: "Incident Resolver", detail: "Compare recovery plans when a resource becomes unavailable." },
  { theme: "simulation", icon: FlaskConical, title: "Scenario Simulator", detail: "See how a change would affect your event before it goes live." },
] as const;

const process = [
  { icon: ListChecks, title: "Set up the event", detail: "Add sessions, rooms, staff, and equipment." },
  { icon: GitCompareArrows, title: "Review a proposal", detail: "Compare changes and see which constraints were checked." },
  { icon: ShieldCheck, title: "Approve the changes", detail: "Apply the plan you choose and track it in History." },
];

function CapabilityPreview({ theme }: { theme: typeof capabilities[number]["theme"] }) {
  return <figure className="landing-feature-visual" data-theme={theme}>
    <div className="feature-preview">
      {theme === "brief" && <>
        <div className="feature-preview-heading"><FileCheck2 size={15} aria-hidden /><strong>Event draft</strong><span className="feature-preview-status">Draft</span></div>
        <div className="feature-draft">
          <p><MessageSquareText size={14} aria-hidden />“A one-day design summit with a keynote and a workshop.”</p>
          <strong>Design Summit</strong>
          <span><CalendarClock size={14} aria-hidden />One day</span>
          <span><ListChecks size={14} aria-hidden />Keynote · Workshop</span>
        </div>
      </>}
      {theme === "schedule" && <>
        <div className="feature-preview-heading"><CalendarClock size={15} aria-hidden /><strong>Room timeline</strong></div>
        <div className="feature-timetable">
          <div className="feature-timetable-row feature-timetable-axis"><span>Room</span><span>09:00</span><span>10:00</span><span>11:00</span></div>
          <div className="feature-timetable-row"><strong>Main Hall</strong><span className="feature-session">Opening keynote</span></div>
          <div className="feature-timetable-row"><strong>Studio B</strong><span className="feature-session feature-workshop">Workshop</span></div>
        </div>
      </>}
      {theme === "recovery" && <>
        <div className="feature-preview-heading"><GitCompareArrows size={15} aria-hidden /><strong>Before &amp; after</strong></div>
        <div className="feature-recovery">
          <strong>Opening keynote</strong>
          <div><span>Before</span><strong><MapPin size={13} aria-hidden />Main Hall</strong><time>09:00</time></div>
          <div><span>After</span><strong><MapPin size={13} aria-hidden />Studio B</strong><time>09:00</time></div>
        </div>
      </>}
      {theme === "simulation" && <>
        <div className="feature-preview-heading"><FlaskConical size={15} aria-hidden /><strong>Simulation result</strong></div>
        <div className="feature-simulation">
          <p><CircleAlert size={14} aria-hidden />What if Studio B closes?</p>
          <div><ArrowRight size={14} aria-hidden /><span><strong>Move the workshop</strong><small>Main Hall · 11:00</small></span></div>
          <p className="feature-simulation-status"><ShieldCheck size={14} aria-hidden />Active schedule unchanged</p>
        </div>
      </>}
    </div>
    <figcaption>Product example</figcaption>
  </figure>;
}

export function LandingPage() {
  const { user, loading } = useAuth();
  const destination = user ? "/events" : "/login";
  return <div className="marketing">
    <header className="marketing-header">
      <div className="public-container marketing-bar">
        <Logo light />
        <nav aria-label="Product"><a href="#features">Capabilities</a><a href="#how-it-works">How it works</a></nav>
        <div className="marketing-account">
          <GuideButton guide={welcome} />
          {loading ? <span role="status">Checking your session…</span> : <>
            <Link className="marketing-enter" to={destination}>{user ? "My Events" : "Sign in"}</Link>
            {!user && <Link className="marketing-enter marketing-register" to="/register">Sign up</Link>}
          </>}
        </div>
      </div>
    </header>
    <main id="main-content">
      <section className="landing-hero" aria-labelledby="landing-title">
        <figure className="landing-visual">
          <img src="/imagery/summit-stage.jpg" alt="" fetchPriority="high" />
          <figcaption>Conference illustration</figcaption>
        </figure>
        <div className="public-container hero-copy">
          <p className="marketing-kicker"><span aria-hidden="true" /> Event operations software</p>
          <h1 id="landing-title">Plan the event.<br /><span>Run the show.</span></h1>
          <p className="marketing-intro">Build schedules, respond to disruptions, and test changes before they go live.</p>
          <div className="landing-actions">
            {!loading && <ActionHint text={user ? "Open your event portfolio." : "Create your account to start planning an event."}>
              <Link className="action-link" to={user ? "/events" : "/register"}>{user ? "Open workspace" : "Get started"}<ArrowRight size={18} aria-hidden /></Link>
            </ActionHint>}
            <a className="landing-secondary" href="#how-it-works">See how it works<ArrowDown size={16} aria-hidden /></a>
          </div>
        </div>
      </section>
      <section className="public-container landing-capabilities" id="features" aria-labelledby="features-title">
        <h2 id="features-title">From planning to live operations</h2>
        <div className="landing-feature-grid">
          {capabilities.map(({ theme, icon: Icon, title, detail }) => <article key={title}>
            <div className="landing-feature-copy">
              <span className="landing-feature-icon"><Icon size={19} aria-hidden /></span>
              <h3>{title}</h3><p>{detail}</p>
            </div>
            <CapabilityPreview theme={theme} />
          </article>)}
        </div>
      </section>
      <section className="public-container landing-process" id="how-it-works" aria-labelledby="process-title">
        <figure>
          <img src="/imagery/team.jpg" alt="" width={1672} height={941} loading="lazy" />
          <figcaption>Conference illustration</figcaption>
        </figure>
        <div className="landing-process-copy">
          <h2 id="process-title">Your team approves the plan.</h2>
          <ol>
            {process.map(({ icon: Icon, title, detail }) => <li key={title}>
              <span className="process-icon" aria-hidden="true"><Icon size={19} /></span>
              <div><strong>{title}</strong><p>{detail}</p></div>
            </li>)}
          </ol>
        </div>
      </section>
    </main>
    <footer className="public-container marketing-footer"><Logo />{!loading && <Link className="text-link" to={destination}>{user ? "My Events" : "Sign in"}</Link>}</footer>
  </div>;
}
