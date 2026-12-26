import { ValidatedForm } from "../components/ValidatedForm";
import { ArrowLeft, ArrowRight, CalendarDays, CalendarPlus, Check, ChevronDown, ClipboardCheck, ClipboardList, Clock3, DoorOpen, Layers3, MapPin, MessageSquare, Plus, Save, Sparkles, Trash2, UsersRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { EventDetailsFields, eventPayload, validateEventDetails, type EventFields } from "../components/EventDetailsFields";
import { availabilityInUtc, ResourceAvailabilityFields, ResourceRequirementFields, type AvailabilityInput } from "../components/ResourcePlanningFields";
import { AIToolHeader, Failure, PendingCreation, Stepper, WorkspaceBanner } from "../components/WorkspaceUI";
import { Button } from "../components/ui/Button";
import { useAuth } from "../features/auth/AuthContext";
import { useCreationRequest } from "../features/events/useCreationRequest";
import { creation as creationGuides } from "../features/guidance/guides";
import { Shell } from "../layouts/WorkspaceLayout";
import { api } from "../lib/api";
import { eventCover } from "../lib/eventCover";
import { summarizePlanningRules } from "../lib/planningRules";
import { queryClient } from "../lib/query";
import type { DraftContent, DraftSession, PlanningRules, ResourceKind, ResourceRequirement } from "../lib/types";
import { localInput, splitList, timezoneISO } from "../lib/utils";
import "./create-event.css";

type DraftResource = { id: string; name: string; kind: ResourceKind; capacity: string; quantity: string; capabilities: string; roles: string; availability: AvailabilityInput[]; confirmed: boolean };
type DraftActivity = { id: string; title: string; duration: string; attendance: string; requirements: string; resourceRequirements: ResourceRequirement[] };
const steps = ["Event details", "Rooms", "Staff & equipment", "Activities", "Review"];
const stepIcons = [CalendarDays, DoorOpen, UsersRound, Layers3, ClipboardCheck];
const emptyDetails: EventFields = { name: "", description: "", venue: "", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, starts: "", ends: "", attendance: "" };
const emptyRules: PlanningRules = { dependencies: [], exclusive_activity_ids: [], non_overlap: [] };

function resourcesFrom(draft: DraftContent): DraftResource[] {
  return draft.resource_placeholders.map(item => ({ id: item.draft_id ?? crypto.randomUUID(), name: item.name, kind: item.kind, capacity: String(item.capacity ?? ""),
    quantity: String(item.quantity ?? ""), capabilities: (item.capabilities ?? []).join(", "), roles: (item.roles ?? []).join(", "),
    availability: (item.availability ?? []).map(row => ({ ...row, start: row.start ?? "", end: row.end ?? "" })), confirmed: item.confirmed ?? false }));
}
function activitiesFrom(draft: DraftContent): DraftActivity[] {
  return draft.activities.map(item => ({ id: item.draft_id ?? crypto.randomUUID(), title: item.title, duration: String(item.duration_minutes ?? ""), attendance: String(item.attendance ?? ""),
    requirements: item.requirements.join(", "), resourceRequirements: item.resource_requirements ?? [] }));
}

export function CreateEventPage() {
  const [params] = useSearchParams();
  const draftId = params.get("draft");
  const stored = useQuery({ queryKey: ["event-draft", draftId], queryFn: () => api.readDraft(draftId!), enabled: Boolean(draftId) });
  return <Shell><div className="event-create">
    {stored.isLoading || stored.isError ? <>
      <WorkspaceBanner title="Create Event" icon={CalendarPlus} guide={creationGuides.details} />
      {stored.isLoading ? <p role="status">Loading event draft…</p> : <Failure error={stored.error} />}
    </> : <EventWizard key={draftId ?? "new"} initial={stored.data} />}
  </div></Shell>;
}

function EventWizard({ initial }: { initial?: DraftSession }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const creation = useCreationRequest<Record<string, unknown>>(user!.id, "event");
  const [mode, setMode] = useState<"manual" | "ai">(initial ? "ai" : "manual");
  const [step, setStep] = useState(0);
  const [showPreview, setShowPreview] = useState(false);
  const [session, setSession] = useState<DraftSession | undefined>(initial);
  const [details, setDetails] = useState<EventFields>(() => initial ? fieldsFrom(initial.draft) : emptyDetails);
  const [resources, setResources] = useState<DraftResource[]>(initial ? resourcesFrom(initial.draft) : []);
  const [activities, setActivities] = useState<DraftActivity[]>(initial ? activitiesFrom(initial.draft) : []);
  const [rules, setRules] = useState<PlanningRules>(initial?.draft.planning_rules ?? emptyRules);
  const [prompt, setPrompt] = useState("");
  const [answers, setAnswers] = useState("");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    stepHeading.current?.focus({ preventScroll: true });
    stepHeading.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [step]);

  function fieldsFrom(draft: DraftContent): EventFields {
    let timezone = draft.timezone ?? "";
    try { if (timezone) new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { timezone = ""; }
    const clock = (value?: string | null, local?: string | null) => value && timezone ? localInput(value, timezone) : (local ?? value ?? "").slice(0, 16);
    return { name: draft.name ?? "", description: draft.description ?? "", venue: draft.venue ?? "", timezone,
      starts: clock(draft.starts_at, draft.local_starts_at), ends: clock(draft.ends_at, draft.local_ends_at), attendance: String(draft.expected_attendance ?? "") };
  }

  function draftEdits(fields = details): DraftContent {
    const details = fields;
    const timezone = details.timezone.trim();
    const previous = session?.draft;
    const timestamp = (value: string, saved: string | null | undefined) => {
      if (!value) return null;
      if (!timezone) return null;
      if (saved && previous?.timezone === timezone && localInput(saved, timezone) === value.replace(" ", "T")) return saved;
      return timezoneISO(value, timezone);
    };
    return {
        ...session?.draft,
        planning_rules: rules,
        name: details.name || null, description: details.description || null, venue: details.venue || null,
        timezone: timezone || null,
        local_starts_at: details.starts ? details.starts.replace(" ", "T") : null,
        local_ends_at: details.ends ? details.ends.replace(" ", "T") : null,
        starts_at: timestamp(details.starts, previous?.starts_at),
        ends_at: timestamp(details.ends, previous?.ends_at),
        expected_attendance: details.attendance ? Number(details.attendance) : null,
        activities: activities.filter(item => item.title.trim().length >= 2).map(item => ({ draft_id: item.id, title: item.title,
          duration_minutes: Number(item.duration) || null, attendance: item.attendance ? Number(item.attendance) : null, requirements: splitList(item.requirements),
          resource_requirements: item.resourceRequirements.filter(row => row.role.trim() || row.capability.trim()) })),
        resource_placeholders: resources.filter(row => row.name.trim().length >= 2).map(row => ({ draft_id: row.id, name: row.name, kind: row.kind,
          capacity: Number(row.capacity) || null, quantity: Number(row.quantity) || null, capabilities: splitList(row.capabilities), roles: splitList(row.roles), confirmed: row.confirmed,
          availability: row.availability.map(window => {
            try { return { ...window, ...availabilityInUtc(window, timezone) }; } catch { return window; }
          }) })),
        missing_fields: session?.draft.missing_fields ?? [], clarification_questions: session?.draft.clarification_questions ?? [],
    };
  }

  async function generate() {
    if (working.current) return;
    working.current = true; setError(null); setBusy(true);
    try {
      const response = session ? await api.clarifyDraft(session.id, session.version, draftEdits(), answers) : await api.interpretDraft(prompt);
      setSession(response); setDetails(fieldsFrom(response.draft));
      setRules(response.draft.planning_rules ?? emptyRules);
      const nextResources = resourcesFrom(response.draft).map(row => {
        const existing = resources.find(item => item.id === row.id);
        return { ...row, confirmed: existing?.confirmed ?? row.confirmed };
      });
      setResources(nextResources); setActivities(activitiesFrom(response.draft)); setAnswers("");
      window.history.replaceState(window.history.state, "", `/events/new?draft=${response.id}`);
      toast.success(session ? "Event draft updated" : "AI draft ready to review");
    } catch (caught) { setError(caught); } finally { working.current = false; setBusy(false); }
  }

  async function saveProgress(fields = details, notify = true) {
    if (!session || working.current) return false;
    working.current = true; setError(null); setBusy(true);
    try {
      const next = await api.saveDraftEdits(session.id, session.version, draftEdits(fields));
      setSession(next);
      const storedResources = new Map(resourcesFrom(next.draft).map(row => [row.id, row]));
      setResources(rows => rows.map(row => ({ ...row, availability: storedResources.get(row.id)?.availability ?? row.availability })));
      queryClient.setQueryData(["event-draft", next.id], next);
      if (notify) toast.success("Event draft progress saved");
      return true;
    } catch (caught) { setError(caught); return false; } finally { working.current = false; setBusy(false); }
  }

  function addResource(kind: ResourceKind) {
    setResources([...resources, { id: crypto.randomUUID(), name: "", kind, capacity: "", quantity: "1", capabilities: "", roles: "", availability: [], confirmed: true }]);
  }

  async function save(retry = false) {
    if (working.current) return;
    working.current = true; setError(null); setBusy(true);
    try {
      const event = await creation.send(api.createEvent, retry ? undefined : creationPayload());
      await queryClient.invalidateQueries({ queryKey: ["events"] });
      toast.success("Event draft created");
      navigate(`/events/${event.id}/schedule`);
    } catch (caught) { setError(caught); } finally { working.current = false; setBusy(false); }
  }

  function creationPayload() {
    const included = resources.filter(item => item.confirmed);
    if (unresolved.length) { setStep(0); throw Error(`Review these scheduling requirements in the event assistant. ${unresolved.join(" ")}`); }
    if (requiredRoom) { setStep(1); throw Error(`Confirm ${resources.find(row => row.id === requiredRoom)?.name ?? "the required room"} to keep the activity's room requirement.`); }
    const includedIds = new Set(included.map(item => item.id));
    const optional = [...(rules.preferences ?? [])];
    const constraints = rules.constraints?.map(rule => {
      if (!rule.preferred_room_id || includedIds.has(rule.preferred_room_id)) return rule;
      const label = resources.find(row => row.id === rule.preferred_room_id)?.name;
      const title = activities.find(row => row.id === rule.activity_id)?.title;
      if (label && title) optional.push(`Prefer ${label} for ${title} if available.`);
      return { ...rule, preferred_room_id: null };
    });
    const resourceAvailability = new Map(included.map(item => {
      try { return [item.id, item.availability.map(window => availabilityInUtc(window, details.timezone))] as const; }
      catch (cause) { setStep(item.kind === "ROOM" ? 1 : 2); throw new Error(`Review availability for ${item.name}. ${cause instanceof Error ? cause.message : "Enter a valid window."}`); }
    }));
    if (included.some(item => item.name.trim().length < 2 || (item.kind === "ROOM" && Number(item.capacity) < 1) || (item.kind === "EQUIPMENT" && Number(item.quantity) < 1))) throw Error("Complete the names, capacities and quantities for confirmed resources.");
    if (activities.some(item => item.title.trim().length < 2 || (item.duration !== "" && Number(item.duration) < 1))) throw Error("Enter a title for each activity and a positive duration when available.");
    return {
      ...eventPayload(details),
      resources: included.map(item => ({ name: item.name.trim(), code: item.id, kind: item.kind,
        capacity: item.kind === "ROOM" ? Number(item.capacity) : null, quantity: item.kind === "EQUIPMENT" ? Number(item.quantity) : 1,
        capabilities: splitList(item.capabilities), availability: resourceAvailability.get(item.id),
        metadata: item.kind === "STAFF" ? { roles: splitList(item.roles) } : {} })),
      planning_rules: { ...rules, constraints, preferences: [...new Set(optional)] },
      activities: activities.map(item => ({ title: item.title.trim(), code: item.id, duration_minutes: item.duration ? Number(item.duration) : null,
        expected_attendance: Number(item.attendance) || 0, required_capabilities: splitList(item.requirements), resource_requirements: item.resourceRequirements })),
    };
  }

  async function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (step === steps.length - 1 || submitter?.getAttribute("value") === "save-draft") void save();
    else {
      if (step === 0 && session && session.draft.timezone !== details.timezone.trim() && !(await saveProgress(details, false))) return;
      setError(null); setStep(step + 1);
    }
  }

  const firstGuide = mode === "manual" ? creationGuides.details : session ? creationGuides.clarify : creationGuides.brief;
  const guide = [firstGuide, creationGuides.rooms, creationGuides.staff, creationGuides.activities, creationGuides.review][step];
  const banner = <WorkspaceBanner title="Create Event" icon={CalendarPlus} guide={guide} />;
  if (creation.pending) return <>{banner}<PendingCreation busy={busy} error={error} onRetry={() => void save(true)} /></>;

  const StepIcon = stepIcons[step];
  const confirmedResources = resources.filter(row => row.confirmed);
  const clarificationQuestions = session?.draft.clarification_questions ?? [];
  const missingFields = [!details.name.trim() && "Event name", !details.starts && "Event start", !details.ends && "Event end", !details.timezone.trim() && "Event time zone"].filter(Boolean);
  const unresolved = session?.draft.unresolved_requirements ?? [];
  const requiredRoom = rules.constraints?.find(rule => rule.room_id && !confirmedResources.some(row => row.id === rule.room_id))?.room_id;
  const stepResources = resources.filter(row => step === 1 ? row.kind === "ROOM" : row.kind !== "ROOM");
  const requirements = summarizePlanningRules(rules, details.timezone,
    id => activities.find(row => row.id === id)?.title ?? "Missing activity",
    id => resources.find(row => row.id === id)?.name ?? "Missing room");
  const optionalPreferences = requirements.filter(line => /^(?:Prefer |Preference · )/.test(line));
  const requiredSchedulingRules = requirements.filter(line => !/^(?:Prefer |Preference · )/.test(line));
  const starts = details.starts.replace("T", " ");
  const ends = details.ends.replace("T", " ");
  const period = [starts, ends].filter(Boolean).join(" – ");
  const previewCover = details.name || details.description
    ? eventCover({ id: "draft-preview", name: details.name, description: details.description })
    : "/imagery/venue.jpg";

  const draftPreview = <aside className="surface-card wizard-summary" aria-label="Draft summary" data-expanded={showPreview}>
    <button className="wizard-summary-toggle" type="button" aria-expanded={showPreview} aria-controls="event-draft-preview" onClick={() => setShowPreview(value => !value)}>
      <ClipboardList size={17} aria-hidden />Draft preview<ChevronDown size={16} aria-hidden />
    </button>
    <div id="event-draft-preview" className="wizard-summary-panel">
      <figure><img src={previewCover} alt="" /><figcaption>Illustrative cover</figcaption></figure>
      <div className="wizard-summary-content">
        <h2 dir="auto">{details.name.trim() || "Event draft"}</h2>
        <dl>
          {starts && <div><dt><CalendarDays size={16} aria-hidden />Starts</dt><dd>{starts}</dd></div>}
          {ends && <div><dt><CalendarDays size={16} aria-hidden />Ends</dt><dd>{ends}</dd></div>}
          {period && details.timezone && <div><dt><Clock3 size={16} aria-hidden />Time zone</dt><dd>{details.timezone}</dd></div>}
          {details.venue && <div><dt><MapPin size={16} aria-hidden />Venue</dt><dd dir="auto">{details.venue}</dd></div>}
          {details.attendance && <div><dt><UsersRound size={16} aria-hidden />Attendance</dt><dd>{details.attendance}</dd></div>}
          <div><dt><Layers3 size={16} aria-hidden />Activities</dt><dd>{activities.length}</dd></div>
          {resources.length > 0 && <div><dt><DoorOpen size={16} aria-hidden />Confirmed resources</dt><dd>{confirmedResources.length} of {resources.length}</dd></div>}
        </dl>
        {details.description.trim() && <section className="wizard-summary-description" aria-labelledby="wizard-preview-description">
          <h3 id="wizard-preview-description">Description</h3>
          <p dir="auto">{details.description}</p>
        </section>}
      </div>
    </div>
  </aside>;
  return <>{banner}<div className="wizard-layout">
    {draftPreview}
  <div className="wizard-main">
    {step === 0 && <div className="mode-grid wizard-modes" role="group" aria-label="Creation method">
      {([{ id: "manual", title: "Create manually", detail: "Start with a blank form", icon: ClipboardList },
        { id: "ai", title: "Create with AI", detail: "Start with a brief in Hebrew or English", icon: Sparkles }] as const).map(({ id, title, detail, icon: Icon }) =>
        <button className="mode-card" data-ai={id === "ai"} type="button" aria-pressed={mode === id} onClick={() => { setMode(id); setError(null); }} key={id}>
          <span className="page-icon"><Icon size={20} aria-hidden /></span><span><strong>{title}</strong><small>{detail}</small></span>
          {mode === id && <span className="wizard-mode-check" aria-hidden="true"><Check size={14} /></span>}
        </button>)}
    </div>}
    <div className="wizard-steps"><Stepper steps={steps} current={step} /></div>
    {mode === "ai" && step === 0 && <section className="surface-card section-pad ai-tool-panel wizard-ai-panel">
      <AIToolHeader title={session ? "Clarify your draft" : "AI event assistant"} description={guide.intro} />
      {unresolved.length > 0 && <div className="wizard-missing"><strong>Scheduling requirements to resolve</strong><ul className="wizard-questions">
        {unresolved.map(requirement => <li key={requirement} dir="auto">{requirement}</li>)}
      </ul></div>}
      {clarificationQuestions.length ? <ul className="wizard-questions">{clarificationQuestions.map(q => <li key={q}><MessageSquare size={16} aria-hidden /><span dir="auto" lang={session?.draft.response_preference?.language}>{q}</span></li>)}</ul> : null}
      {session && missingFields.length ? <div className="wizard-missing">
        <strong>Required event details</strong><ul className="wizard-chips">{missingFields.map(field => <li key={String(field)}>{field}</li>)}</ul>
      </div> : null}
      {session?.draft.activities.some(row => !row.duration_minutes) && <details className="soft-card p-3"><summary className="text-link">Add activity durations</summary><div className="field-grid mt-3">{activities.map(row => <label key={row.id}><span className="field-label">{row.title} · minutes</span><input className="field-input" type="number" min={1} max={10080} value={row.duration} onChange={e => setActivities(items => items.map(item => item.id === row.id ? { ...item, duration: e.target.value } : item))} /></label>)}</div></details>}
      <label><span className="field-label">{session ? "Clarification answers" : "Event brief"}</span>
        <textarea className="field-textarea" dir="auto" rows={3} maxLength={5000} value={session ? answers : prompt}
          placeholder={session ? "Add any information you have…" : "Describe dates, rooms, attendees and activities…"}
          onChange={e => session ? setAnswers(e.target.value) : setPrompt(e.target.value)} /></label>
      <div><Button type="button" className="ai-button" loading={busy} disabled={(session ? answers : prompt).trim().length < 3}
        hint={session ? "Use your answers to update the current draft." : "Extract event details and suggest resources for you to review."}
        onClick={generate}><Sparkles size={17} aria-hidden />{busy ? "Understanding your event…" : session ? "Update AI draft" : "Generate event draft"}</Button></div>
    </section>}
    <ValidatedForm className="surface-card wizard-form" onSubmit={next} validate={validateEventDetails}>
      <header className="wizard-form-heading">
        <span className="wizard-section-icon"><StepIcon size={18} aria-hidden /></span>
        <div>
          <h2 ref={stepHeading} tabIndex={-1} className="panel-heading">{steps[step]}</h2>
          {(step !== 0 || mode === "manual") && <p className="guide-step-text">{guide.intro}</p>}
        </div>
      </header>
      {step === 0 && <EventDetailsFields value={details} onChange={setDetails} disabled={busy}
        onConfirmTimeZone={async fields => { if (await saveProgress(fields, false)) setDetails(fields); }}
        timezoneSuggestion={details.venue === (session?.draft.venue ?? "") ? session?.draft.timezone_suggestion : null} />}
      {(step === 1 || step === 2) && <>
        {mode === "ai" && stepResources.length > 0 && <div className="wizard-missing flex flex-wrap items-center justify-between gap-2">
          <div><strong>{stepResources.filter(item => item.confirmed).length} of {stepResources.length} confirmed</strong><p className="muted text-sm">Only confirmed resources are included in your event.</p></div>
          {stepResources.some(item => !item.confirmed) && <Button type="button" variant="secondary" disabled={busy}
            hint="Include all resources on this step. Check that each one is available first."
            onClick={() => setResources(rows => rows.map(item => stepResources.includes(item) ? { ...item, confirmed: true } : item))}><Check size={16} aria-hidden />Confirm all on this step</Button>}
        </div>}
        {!resources.some(item => step === 1 ? item.kind === "ROOM" : item.kind !== "ROOM") && <p className="wizard-empty">{step === 1 ? "No rooms added" : "No staff or equipment added"}</p>}
        {resources.map((item, index) => (step === 1 ? item.kind === "ROOM" : item.kind !== "ROOM") &&
          <fieldset className="edit-row" key={item.id} disabled={busy}>
            <legend>{item.name.trim() || (item.kind === "ROOM" ? "Room" : item.kind === "STAFF" ? "Staff member" : "Equipment")}</legend>
            <div className="field-grid">
              <label><span className="field-label">Name</span><input className="field-input" minLength={2} maxLength={160} required={item.confirmed} value={item.name} onChange={e => setResources(rows => rows.map((r, i) => i === index ? { ...r, name: e.target.value } : r))} /></label>
              {item.kind !== "STAFF" && <label><span className="field-label">{item.kind === "ROOM" ? "Capacity" : "Quantity"}</span><input className="field-input" type="number" min={1} required={item.confirmed} value={item.kind === "ROOM" ? item.capacity : item.quantity} onChange={e => setResources(rows => rows.map((r, i) => i === index ? { ...r, [r.kind === "ROOM" ? "capacity" : "quantity"]: e.target.value } : r))} /></label>}
              <label><span className="field-label">{item.kind === "ROOM" ? "Room features" : item.kind === "STAFF" ? "Skills" : "Equipment capabilities"}</span><input className="field-input" value={item.capabilities} onChange={e => setResources(rows => rows.map((r, i) => i === index ? { ...r, capabilities: e.target.value } : r))} /></label>
              {item.kind === "STAFF" && <label><span className="field-label">Roles</span><input className="field-input" value={item.roles} onChange={e => setResources(rows => rows.map(r => r.id === item.id ? { ...r, roles: e.target.value } : r))} /></label>}
              <label className="check-line"><input type="checkbox" checked={item.confirmed} onChange={e => setResources(rows => rows.map((r, i) => i === index ? { ...r, confirmed: e.target.checked } : r))} />Include in event</label>
            </div>
            <details className="form-section mt-2" open={item.availability.length > 0 || undefined}>
              <summary>Availability <span>{item.availability.length || "Event hours"}</span><ChevronDown size={16} aria-hidden /></summary>
              <ResourceAvailabilityFields value={item.availability} timezone={details.timezone} required={item.confirmed}
                onChange={availability => setResources(rows => rows.map(row => row.id === item.id ? { ...row, availability } : row))} />
            </details>
            <Button type="button" variant="ghost" onClick={() => setResources(rows => rows.filter((_, i) => i !== index))}><Trash2 size={16} />Remove</Button>
          </fieldset>)}
        <div className="flex gap-2 flex-wrap">{(step === 1 ? ["ROOM"] : ["STAFF", "EQUIPMENT"] as const).map(kind => <Button type="button" variant="secondary" key={kind} onClick={() => addResource(kind as ResourceKind)}><Plus size={16} />Add {kind.toLowerCase()}</Button>)}</div>
      </>}
      {step === 3 && <>
        <p className="wizard-empty">{activities.length ? "Times and rooms can be assigned later in Schedule." : "No activities added"}</p>
        {activities.map((item, index) => <fieldset className="edit-row" key={item.id}><legend>Activity</legend>
          <div className="field-grid">{([{ key: "title", label: "Title" }, { key: "duration", label: "Duration in minutes", min: 1 },
            { key: "attendance", label: "Expected attendance", min: 0 }, { key: "requirements", label: "Required room features" }] as const).map(field =>
            <label key={field.key}><span className="field-label">{field.label}</span><input className="field-input" required={field.key === "title"} minLength={field.key === "title" ? 2 : undefined} type={"min" in field ? "number" : "text"} min={"min" in field ? field.min : undefined} value={item[field.key]}
              onChange={e => setActivities(rows => rows.map((r,i) => i === index ? { ...r, [field.key]: e.target.value } : r))} /></label>)}</div>
          <details className="form-section mt-2" open={item.resourceRequirements.length > 0 || undefined}>
            <summary>Staff and equipment requirements <span>{item.resourceRequirements.length || ""}</span><ChevronDown size={16} aria-hidden /></summary>
            <ResourceRequirementFields value={item.resourceRequirements} disabled={busy} onChange={resourceRequirements => setActivities(rows => rows.map(row => row.id === item.id ? { ...row, resourceRequirements } : row))} />
          </details>
          <label className="check-line mt-2"><input type="checkbox" checked={rules.exclusive_activity_ids.includes(item.id)} onChange={e => setRules(previous => ({ ...previous, exclusive_activity_ids: e.target.checked ? [...previous.exclusive_activity_ids, item.id] : previous.exclusive_activity_ids.filter(id => id !== item.id) }))} />Runs alone across all rooms</label>
          {activities.length > 1 && <details className="form-section mt-2">
            <summary>Dependencies <ChevronDown size={16} aria-hidden /></summary>
            <div className="grid gap-2">
              {activities.filter(row => row.id !== item.id && row.title.trim()).map(row => {
                const dependency = rules.dependencies.find(rule => rule.predecessor_id === row.id && rule.successor_id === item.id);
                return <div className="grid gap-2" key={row.id}>
                  <label className="check-line"><input type="checkbox" checked={Boolean(dependency)} onChange={e => {
                    const include = e.target.checked;
                    setRules(previous => ({ ...previous, dependencies: include
                      ? [...previous.dependencies, { predecessor_id: row.id, successor_id: item.id, minimum_gap_minutes: 0 }]
                      : previous.dependencies.filter(rule => rule.predecessor_id !== row.id || rule.successor_id !== item.id) }));
                  }} />After {row.title}</label>
                  {dependency && <label><span className="field-label">Gap after {row.title} in minutes</span>
                    <input className="field-input" type="number" min={0} max={1440} required value={dependency.minimum_gap_minutes} onChange={e => {
                      const minimum_gap_minutes = Number(e.target.value);
                      setRules(previous => ({ ...previous, dependencies: previous.dependencies.map(rule =>
                        rule.predecessor_id === row.id && rule.successor_id === item.id ? { ...rule, minimum_gap_minutes } : rule) }));
                    }} /></label>}
                </div>;
              })}
            </div>
          </details>}
          <Button type="button" variant="ghost" onClick={() => {
            setActivities(rows => rows.filter((_, i) => i !== index));
            setRules(previous => ({ ...previous, dependencies: previous.dependencies.filter(row => row.predecessor_id !== item.id && row.successor_id !== item.id), exclusive_activity_ids: previous.exclusive_activity_ids.filter(id => id !== item.id), non_overlap: previous.non_overlap.filter(row => row.activity_id !== item.id && row.other_activity_id !== item.id), constraints: previous.constraints?.filter(row => row.activity_id !== item.id) }));
          }}><Trash2 size={16} />Remove</Button>
        </fieldset>)}
        <div><Button type="button" variant="secondary" hint="Add a session to the draft. You can choose its time and room later."
          onClick={() => setActivities([...activities, { id: crypto.randomUUID(), title: "", duration: "", attendance: "", requirements: "", resourceRequirements: [] }])}><Plus size={16} />Add activity</Button></div>
      </>}
      {step === 4 && <div className="wizard-review">
        <div className="wizard-review-intro">
          <h3 dir="auto">{details.name}</h3>
          <dl>
            <div><dt><CalendarDays size={15} aria-hidden />Schedule</dt><dd>{period} · {details.timezone}</dd></div>
            {details.venue && <div><dt><MapPin size={15} aria-hidden />Venue</dt><dd dir="auto">{details.venue}</dd></div>}
            {details.attendance && <div><dt><UsersRound size={15} aria-hidden />Expected attendance</dt><dd>{details.attendance}</dd></div>}
          </dl>
          {details.description && <p dir="auto">{details.description}</p>}
        </div>
        <div className="wizard-review-grid">
          <section><h4>Confirmed resources</h4>{confirmedResources.length
            ? <ul className="wizard-chips">{confirmedResources.map(row => <li key={row.id} dir="auto">{row.name}</li>)}</ul>
            : <p className="wizard-empty">No resources will be added.</p>}
            {confirmedResources.length < resources.length && <div className="grid gap-2">
              <p className="muted text-sm">{resources.length - confirmedResources.length} unconfirmed {resources.length - confirmedResources.length === 1 ? "resource will" : "resources will"} be left out.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => setResources(rows => rows.map(row => ({ ...row, confirmed: true })))}><Check size={15} aria-hidden />Confirm all resources</Button>
                <button type="button" className="text-link" onClick={() => setStep(resources.some(row => row.kind === "ROOM" && !row.confirmed) ? 1 : 2)}>Review resources</button>
              </div>
            </div>}
          </section>
          <section><h4>Activities</h4>{activities.length
            ? <ul className="wizard-chips">{activities.map(row => <li key={row.id} dir="auto">{row.title}{row.duration && ` · ${row.duration} min`}</li>)}</ul>
            : <p className="wizard-empty">None added</p>}</section>
        </div>
        {requiredSchedulingRules.length > 0 && <div className="soft-card p-3">
          <h4>Required scheduling rules</h4>
          <ul className="list-disc pl-5">{requiredSchedulingRules.map((line, index) => <li key={index}>{line}</li>)}</ul>
        </div>}
        {optionalPreferences.length > 0 && <div className="soft-card p-3">
          <h4>Optional scheduling preferences</h4>
          <ul className="list-disc pl-5">{optionalPreferences.map((line, index) => <li key={index}>{line}</li>)}</ul>
        </div>}
        {unresolved.length > 0 && <section className="soft-card p-3"><h4>Scheduling requirements to resolve</h4>
          <ul className="list-disc pl-5">{unresolved.map(requirement => <li key={requirement} dir="auto">{requirement}</li>)}</ul>
          <button type="button" className="text-link" onClick={() => setStep(0)}>Open event assistant</button>
        </section>}
      </div>}
      <Failure error={error} />
      <footer className="wizard-actions">
        {step > 0 ? <Button type="button" variant="ghost" onClick={() => setStep(step - 1)} disabled={busy}><ArrowLeft size={16} aria-hidden />Back</Button> : <Link className="text-link" to="/events">Cancel</Link>}
        <div className="wizard-action-group">
          <Button type="submit" loading={busy && step === 4} disabled={busy}
            hint={step === 4 ? "Create the event and open its schedule." : `Go to ${steps[step + 1]} and keep your entries.`}>
            {step === 4 ? "Create draft" : "Continue"}{!busy && <ArrowRight size={16} aria-hidden />}
          </Button>
          {step !== 4 && <Button type="submit" value="save-draft" variant="secondary" hint="Create the event now with your confirmed resources and open Schedule." loading={busy && step > 0} disabled={!details.name || !details.starts || !details.ends || busy}>Save draft</Button>}
          {session && <Button type="button" variant="ghost" hint="Save your AI draft to continue editing it later." onClick={() => saveProgress()} disabled={busy}><Save size={15} aria-hidden />Save progress</Button>}
        </div>
      </footer>
    </ValidatedForm>
  </div>
  </div></>;
}
