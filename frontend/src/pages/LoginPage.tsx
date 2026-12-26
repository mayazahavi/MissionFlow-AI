import { ArrowLeft, ArrowRight, CircleAlert, Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { Logo } from "../components/Logo";
import { LoadingState } from "../components/Feedback";
import { ValidatedForm } from "../components/ValidatedForm";
import { Button } from "../components/ui/Button";
import { useAuth } from "../features/auth/AuthContext";
import { GuideButton } from "../features/guidance/Guide";
import { accountGuides } from "../features/guidance/guides";
import { ApiError, prepareAuthentication } from "../lib/api";

function accountError(error: unknown, isRegister: boolean) {
  if (error instanceof ApiError) {
    if (!isRegister && error.status === 401) return "That email and password don’t match. Check your details and try again.";
    if (isRegister && error.status === 409) return "An account already exists for this email. Sign in to continue.";
    return error.message;
  }
  return "We couldn’t connect. Check your connection and try again.";
}

export function LoginPage() {
  const { user, loading, login, register } = useAuth();
  const location = useLocation();
  const isRegister = location.pathname === "/register";
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const [visible, setVisible] = useState(false);
  const from = (location.state as { from?: string } | null)?.from;
  const destination = typeof from === "string" && /^\/events(?:[/?]|$)/.test(from) && !from.includes("\\") ? from : "/events";
  useEffect(() => {
    if (!loading && !user) prepareAuthentication();
  }, [loading, user]);

  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!saving) {
      setWaiting(false);
      return;
    }
    const timer = window.setTimeout(() => setWaiting(true), 4000);
    return () => window.clearTimeout(timer);
  }, [saving]);
  if (loading) return <LoadingState label="Checking your session" />;
  if (user) return <Navigate to={destination} replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password"));
    const email = String(data.get("email")).trim();
    setError("");
    submitting.current = true;
    setSaving(true);
    // Fetch the destination's code in parallel with sign-in, without loading
    // protected data until the session has been established.
    if (destination === "/events") void import("./AppHomePage").catch(() => {});
    try {
      if (isRegister) await register(String(data.get("name")).trim(), email, password, String(data.get("confirmation")));
      else await login(email, password);
      toast.success(isRegister ? "Account created" : "Signed in successfully");
      navigate(destination, { replace: true });
    } catch (caught) {
      setError(accountError(caught, isRegister));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return <div className="auth-layout">
    <div className="auth-backdrop" aria-hidden="true" />
    <header className="auth-bar"><Logo light /><Link className="auth-home-link" to="/"><ArrowLeft size={16} aria-hidden />Back to home</Link></header>
    <main className="auth-content">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-heading">
          <h1 id="auth-title">{isRegister ? "Create your account" : "Sign in"}</h1>
          <GuideButton guide={isRegister ? accountGuides.register : accountGuides.login} />
        </div>
        <p className="auth-intro">{isRegister ? "Set up your MissionFlow AI workspace." : "Welcome back to your event workspace."}</p>
        <ValidatedForm className="auth-form" key={location.pathname} onSubmit={submit}
          onInput={() => { if (error) setError(""); }}
          validate={data => isRegister ? {
            ...(String(data.get("name") ?? "").trim().length < 2 ? { name: "Enter your full name." } : {}),
            ...(data.get("password") !== data.get("confirmation") ? { confirmation: "The passwords must match." } : {}),
          } : {}}>
          {isRegister && <div data-field>
            <label className="field-label" htmlFor="full-name">Full name</label>
            <input className="field-input" id="full-name" name="name" data-required-message="Enter your full name." required minLength={2} maxLength={160} autoComplete="name" />
          </div>}
          <div data-field>
            <label className="field-label" htmlFor="email">Email address</label>
            <input className="field-input" id="email" name="email" type="email" data-required-message="Enter your email address." required autoComplete="username" />
          </div>
          <div data-field>
            <label htmlFor="password" className="field-label">Password</label>
            <div className="password-field">
              <input className="field-input" id="password" name="password" data-required-message="Enter your password." type={visible ? "text" : "password"} required minLength={isRegister ? 12 : 8} maxLength={200} autoComplete={isRegister ? "new-password" : "current-password"} aria-describedby={isRegister ? "password-policy" : undefined} />
              <button type="button" onClick={() => setVisible(!visible)} aria-label={visible ? "Hide password" : "Show password"}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </div>
            {isRegister && <p id="password-policy" className="field-hint">Use at least 12 characters.</p>}
          </div>
          {isRegister && <div data-field>
            <label className="field-label" htmlFor="confirm-password">Confirm password</label>
            <input className="field-input" id="confirm-password" name="confirmation" type="password" data-required-message="Confirm your password." required minLength={12} maxLength={200} autoComplete="new-password" />
          </div>}
          {error && <div className="auth-error" role="alert"><CircleAlert size={18} aria-hidden /><span>{error}</span></div>}
          <Button className="auth-submit" type="submit" size="lg" loading={saving}
            hint={isRegister ? "Create your account and open your new workspace." : "Sign in to access your events."}>
            {isRegister ? "Create account" : "Sign in"}{!saving && <ArrowRight size={17} aria-hidden />}
          </Button>
          {waiting && <p className="field-hint" role="status">The server may be starting up. Please keep this page open.</p>}
        </ValidatedForm>
        <p className="auth-switch">{isRegister ? "Already have an account?" : "Don’t have an account?"}{" "}
          <Link className="text-link" to={isRegister ? "/login" : "/register"} state={location.state} onClick={() => { setError(""); setVisible(false); }}>
            {isRegister ? "Sign in" : "Create an account"}
          </Link>
        </p>
      </section>
    </main>
  </div>;
}
