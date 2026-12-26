import { DateTimeField } from "../components/DateTimeField";
import { ValidatedForm } from "../components/ValidatedForm";
import { ComparisonTimeline } from "../components/ComparisonTimeline";
import { Activity, AlertTriangle, ArrowDownLeft, ArrowRightLeft, Box, CalendarDays, CheckCircle2, Clock, DoorOpen, FlaskConical, Gauge, GitCompareArrows, Plus, Sparkles, UsersRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { AIToolHeader, DiagnosticList, DiffTable, Failure, ReviewDisclosure, ReviewExplanation, ReviewMetric, Stepper, WorkflowEventContext, WorkspaceBanner, WorkspaceSectionTitle, disruptionHint } from "../components/WorkspaceUI";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { useWorkspace } from "../features/events/WorkspaceContext";
import { simulations } from "../features/guidance/guides";
import { ApiError, api } from "../lib/api";
import { summarizePlanningRules } from "../lib/planningRules";
import type { Hypothesis, PlanningRules, SimulationImpact, SimulationResult, Unavailability } from "../lib/types";
import { formatDate, formatTime, localInput, timezoneISO } from "../lib/utils";

type Stage = "analysis" | "computation" | "explanation";
const hasOffset = (value: string) => /(?:Z|[+-]\d{2}:\d{2})$/i.test(value);

function Metrics({ impact }: { impact: SimulationImpact }) {
  return <dl className="review-metrics" aria-label="Computed plan metrics">
    <ReviewMetric label="Activities changed" value={impact.changed_activities} icon={CalendarDays} />
    <ReviewMetric label="Minutes delayed" value={impact.total_delay_minutes} icon={Clock} tone="amber" />
    <ReviewMetric label="Minutes advanced" value={impact.total_advance_minutes} icon={ArrowDownLeft} tone="blue" />
    <ReviewMetric label="Total shift in minutes" value={impact.absolute_shift_minutes} icon={ArrowRightLeft} tone="blue" />
    <ReviewMetric label="Room changes" value={impact.room_moves} icon={DoorOpen} />
    <ReviewMetric label="Staff changes" value={impact.staff_reassignments} icon={UsersRound} tone="violet" />
    <ReviewMetric label="Equipment changes" value={impact.equipment_reassignments} icon={Box} tone="violet" />
    <ReviewMetric label="Disruption score" value={impact.disruption_score} icon={Gauge} tone="amber" hint={disruptionHint} />
  </dl>;
}

export function WhatIfPage() {
  const { canManage } = useWorkspace();
  if (!canManage) return <><WorkspaceBanner title="Simulations" guide={simulations.viewer} icon={FlaskConical} /><p className="workspace-context-note">An event manager can run a simulation.</p></>;
  return <ScenarioWorkspace />;
}

function ScenarioWorkspace() {
  const { snapshot, refetch } = useWorkspace();
  const { event, resources, activities } = snapshot;
  const [text, setText] = useState("");
  const [hypothesis, setHypothesis] = useState<Hypothesis>();
  const [baseVersion, setBaseVersion] = useState(0);
  const [closures, setClosures] = useState<Unavailability[]>([]);
  const [changes, setChanges] = useState<Hypothesis["changes"]>([]);
  const [rules, setRules] = useState<PlanningRules>();
  const [manual, setManual] = useState(false);
  const [answer, setAnswer] = useState("");
  const [answers, setAnswers] = useState<string[]>([]);
  const [analyzedText, setAnalyzedText] = useState("");
  const [stage, setStage] = useState<Stage>();
  const operation = useRef<AbortController | null>(null);
  const description = useRef<HTMLTextAreaElement>(null);
  const resultSection = useRef<HTMLElement>(null);
  const [error, setError] = useState<unknown>();
  const [result, setResult] = useState<SimulationResult>();
  const busy = stage !== undefined;
  const stale = Boolean((hypothesis || manual) && baseVersion !== event.version);
  const needsReanalysis = Boolean(hypothesis && text.trim() !== analyzedText);
  const displayClock = (value: string) => hasOffset(value) ? localInput(value, event.timezone) : value;
  const instant = (value: string) => hasOffset(value) ? value : timezoneISO(value, event.timezone);
  const requirements = summarizePlanningRules(rules, event.timezone,
    id => activities.find(row => row.id === id)?.title ?? "Missing activity",
    id => resources.find(row => row.id === id)?.name ?? "Missing room");
  useEffect(() => { toast.dismiss(); }, []);
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => { if (result) resultSection.current?.focus(); }, [result]);

  async function perform<T>(which: Stage, action: (signal: AbortSignal) => Promise<T>, accept: (value: T) => void) {
    if (operation.current) return;
    const active = new AbortController();
    operation.current = active;
    setError(undefined);
    setStage(which);
    try {
      const value = await action(active.signal);
      if (!active.signal.aborted) accept(value);
    } catch (caught) {
      if (active.signal.aborted) return;
      setError(caught);
      if (caught instanceof ApiError && caught.code === "STALE_SCENARIO") void refetch();
    } finally {
      if (operation.current === active) {
        operation.current = null;
        setStage(undefined);
      }
    }
  }

  async function interpret(form: FormEvent, followUp = false) {
    form.preventDefault();
    if (operation.current) return;
    const raw = text.trim();
    if (raw.length < 3 || raw.length > 5000) {
      setError(new Error("Enter a scenario description between 3 and 5,000 characters."));
      return;
    }
    const answerText = answer.trim();
    const next = followUp ? (answers.at(-1) === answerText ? answers : [...answers, answerText].slice(-5))
      : raw === analyzedText ? answers : [];
    if (followUp && !answer.trim()) return;
    setResult(undefined);
    await perform("analysis", signal => api.interpretScenario(event.id, raw, next, event.version,
      followUp && !stale ? hypothesis : undefined, signal), response => {
      setHypothesis(response.hypothesis); setBaseVersion(response.base_version); setManual(false);
      setRules(response.hypothesis.planning_rules);
      setAnswers(next); setAnswer(""); setAnalyzedText(raw);
      setClosures(response.hypothesis.unavailability);
      setChanges(response.hypothesis.changes);
    });
  }

  async function run(form: FormEvent) {
    form.preventDefault();
    if (operation.current || stale || needsReanalysis || hypothesis?.clarification_questions.length) return;
    setResult(undefined);
    await perform("computation", async signal => {
      const unavailability = closures.map(row => ({
        ...row, starts_at: instant(row.starts_at), ends_at: instant(row.ends_at),
      }));
      const typedChanges = changes.map(row => ({
        ...row, starts_at: row.starts_at ? instant(row.starts_at) : undefined,
        ends_at: row.ends_at ? instant(row.ends_at) : undefined,
      }));
      const scenario = { base_version: baseVersion, hypothesis: {
        changes: typedChanges, unavailability, clarification_questions: [], planning_rules: rules,
        response_preference: hypothesis?.response_preference,
      } };
      return api.simulate(event.id, scenario, signal);
    }, setResult);
  }

  function reset() {
    operation.current?.abort(); operation.current = null; setStage(undefined);
    setText(""); setHypothesis(undefined); setResult(undefined); setError(null); setManual(false); setClosures([]); setChanges([]);
    setRules(undefined); setAnswers([]); setAnswer(""); setAnalyzedText("");
    requestAnimationFrame(() => description.current?.focus());
  }

  const scenarioInput = <ValidatedForm className="grid gap-3" onSubmit={form => interpret(form)}>
      <AIToolHeader title="AI scenario simulator" description="Describe a possible change and when it would happen." />
      <label><span className="field-label">What would you like to simulate?</span><textarea ref={description} className="field-textarea" required minLength={3} maxLength={5000}
        dir="auto" rows={3} placeholder="If Main Hall becomes unavailable on the event day from 11:00 to 14:00…" value={text} onChange={e => setText(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2"><Button type="submit" className="ai-button" hint="Turn your description into editable changes for review before you run the simulation." loading={stage === "analysis"} disabled={busy}><Sparkles size={17} />Review AI hypothesis</Button>
        <Button type="button" variant="secondary" hint="Select a room and enter the closure times yourself." disabled={busy} onClick={click => {
          click.preventDefault();
          setManual(true); setBaseVersion(event.version); setHypothesis(undefined); setRules(undefined); setResult(undefined); setError(null); setChanges([]);
          setClosures([{ resource_id: "", starts_at: "", ends_at: "" }]);
        }}>Manual room closure</Button></div>
    </ValidatedForm>;
  return <>
    <WorkspaceBanner icon={FlaskConical} title="Simulations" tone="violet" guide={result ? simulations.results : hypothesis || manual ? simulations.review : simulations.describe}
      metadata={<><span dir="auto">{event.name} · Version {event.version}</span><span className="workspace-safe-meta"><CheckCircle2 size={14} aria-hidden />Active schedule stays unchanged</span></>}
      action={result ? <div className="flex flex-wrap gap-2"><Button variant="secondary" hint="Return to the reviewed changes and adjust this scenario." onClick={() => setResult(undefined)}>Edit scenario</Button><Button hint="Clear the current scenario and start a new one." onClick={reset}>New scenario</Button></div> :
      (hypothesis || text || manual || busy) && <Button variant="secondary" hint="Clear your scenario inputs and return to the first step." onClick={reset}>Reset scenario</Button>} />
    <p className="sr-only" role="status">{stage === "analysis" ? "Analyzing scenario"
      : stage === "computation" ? "Running simulation" : stage === "explanation" ? "Retrying AI explanation"
        : result?.search_status === "FEASIBLE" && !stale ? "Simulation result ready. Active schedule unchanged." : ""}</p>
    <div className={result ? "workspace-steps" : "workspace-steps narrow-form"}><Stepper steps={["Describe", "Review hypothesis", "Results"]} current={result ? 2 : hypothesis || manual ? 1 : 0} /></div>
    {!result && (hypothesis || manual ? <div className="narrow-form">
      <ReviewDisclosure title="Edit scenario description">{scenarioInput}</ReviewDisclosure>
    </div> : <div className="workflow-intake"><section className="surface-card section-pad ai-tool-panel">{scenarioInput}</section><WorkflowEventContext snapshot={snapshot} /></div>)}
    <Failure error={error} />
    {!result && Boolean(hypothesis?.clarification_questions.length) && <ValidatedForm className="surface-card section-pad grid gap-3 narrow-form mt-3" onSubmit={form => interpret(form, true)}>
      <h2 className="font-semibold">Clarify the scenario</h2>
      <ul className="list-disc pl-5">{hypothesis?.clarification_questions.map(question => <li key={question} dir="auto">{question}</li>)}</ul>
      <label><span className="field-label">Clarification answer</span><textarea className="field-textarea" dir="auto" value={answer}
        onChange={e => setAnswer(e.target.value)} maxLength={1500} required rows={2} /></label>
      <div><Button type="submit" hint="Use your answer to refine the scenario before running it." loading={stage === "analysis"} disabled={busy}>Analyze with updated details</Button></div>
    </ValidatedForm>}
    {!result && (hypothesis || manual) && <ValidatedForm className="surface-card section-pad narrow-form workspace-review-card grid gap-3 mt-3" onSubmit={run}>
      <WorkspaceSectionTitle title="Review hypothetical changes" icon={GitCompareArrows} />
      <p className="field-hint">{simulations.review.intro}</p>
      <div className="workspace-review-meta"><Badge tone="action">Simulation only</Badge><span className="workspace-inline-meta"><Clock size={15} aria-hidden />{event.timezone} · Version {baseVersion}</span></div>
      {requirements.length > 0 && <section className="workspace-context-note">
        <h3 className="font-semibold">Hypothetical requirements</h3>
        <ul className="list-disc ps-5">{requirements.map((line, index) => <li key={index}>{line}</li>)}</ul>
      </section>}
      {closures.map((row, index) => {
        const equipment = resources.find(item => item.id === row.resource_id && item.kind === "EQUIPMENT");
        return <fieldset className="edit-row field-grid" key={index} disabled={busy}><legend>Resource unavailability</legend>
        <label className="field-wide"><span className="field-label">Resource</span><select aria-label="Resource" className="field-select" required value={row.resource_id}
          onChange={e => setClosures(values => values.map((v,i) => i === index ? {
            ...v, resource_id: e.target.value, unavailable_quantity: null, unit_numbers: [],
          } : v))}>
          <option value="">Choose resource</option>{resources.filter(r => r.is_active).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        {(["starts_at", "ends_at"] as const).map(key => <DateTimeField key={key} label={key === "starts_at" ? "From" : "Until"}
          includeTime required value={displayClock(row[key])} onChange={next => setClosures(values => values.map((v,i) => i === index ? { ...v, [key]: next } : v))} />)}
        {equipment && <label><span className="field-label">Unavailable units</span><input className="field-input" type="number" required
          min={1} max={equipment.quantity} value={row.unavailable_quantity ?? (equipment.quantity === 1 ? 1 : "")}
          onChange={e => setClosures(values => values.map((v,i) => i === index ? {
            ...v, unavailable_quantity: e.target.value ? e.target.valueAsNumber : null, unit_numbers: [],
          } : v))} /></label>}
        {Boolean(row.unit_numbers?.length) && <p className="field-hint">Equipment unit numbers {row.unit_numbers?.join(", ")}</p>}
        <Button type="button" variant="ghost" onClick={() => setClosures(values => values.filter((_, i) => i !== index))}>Remove outage</Button>
      </fieldset>; })}
      {changes.map((row, index) => <fieldset className="edit-row field-grid" key={index} disabled={busy}><legend>Activity change</legend>
        <label className="field-wide"><span className="field-label">Activity</span><select className="field-select" required value={row.activity_id}
          onChange={e => setChanges(values => values.map((v,i) => i === index ? { ...v, activity_id: e.target.value } : v))}>
          <option value="">Choose activity</option>{activities.filter(a => a.status !== "CANCELLED").map(a => <option key={a.id} value={a.id}>{a.title}</option>)}</select></label>
        {(["starts_at", "ends_at"] as const).map(key => <DateTimeField key={key} label={key === "starts_at" ? "New start" : "New end"}
          includeTime value={displayClock(row[key] ?? "")} onChange={next => setChanges(values => values.map((v,i) => i === index ? { ...v, [key]: next } : v))} />)}
        <label><span className="field-label">New room</span><select className="field-select" value={row.room_id ?? ""}
          onChange={e => setChanges(values => values.map((v,i) => i === index ? { ...v, room_id: e.target.value || undefined } : v))}>
          <option value="">Keep current room</option>{resources.filter(r => r.is_active && r.kind === "ROOM").map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <Button type="button" variant="ghost" onClick={() => setChanges(values => values.filter((_, i) => i !== index))}>Remove change</Button>
      </fieldset>)}
      <ReviewDisclosure title="Keep activities fixed">
        <fieldset disabled={busy} className="grid gap-2"><legend className="sr-only">Keep activities fixed</legend>
          {activities.filter(row => row.starts_at && row.status !== "CANCELLED").map(row => <label key={row.id} className="check-line">
            <input type="checkbox" disabled={row.locked} checked={row.locked || Boolean(rules?.constraints?.some(rule => rule.activity_id === row.id && rule.preserve))}
              onChange={e => {
                const checked = e.target.checked;
                setRules(previous => {
                  const existing = previous ?? { dependencies: [], exclusive_activity_ids: [], non_overlap: [] };
                  const constraints = (existing.constraints ?? []).filter(rule => rule.activity_id !== row.id || !rule.preserve);
                  return { ...existing, constraints: checked ? [...constraints, { activity_id: row.id, preserve: true }] : constraints };
                });
              }} />{row.title}{row.locked && " (saved lock)"}
          </label>)}
        </fieldset>
      </ReviewDisclosure>
      <div className="flex flex-wrap gap-2"><Button type="button" variant="secondary" hint="Include another resource outage in this scenario." onClick={() => setClosures(rows => [...rows, { resource_id: "", starts_at: "", ends_at: "" }])}><Plus size={16} />Add outage</Button>
        <Button type="button" variant="secondary" hint="Try a different time, room or assignment for an activity." onClick={() => setChanges(rows => [...rows, { activity_id: "" }])}><Plus size={16} />Add activity change</Button></div>
      {stale && <p className="inline-error" role="status">Event version changed. Interpret the description again, or reset and review a new manual scenario.</p>}
      {needsReanalysis && <p className="field-hint" role="status">Review the edited description before running the simulation.</p>}
      <div><Button type="submit" hint="Check the impact and possible alternatives on a copy of the current plan." loading={stage === "computation"} disabled={busy || stale || needsReanalysis || (!changes.length && !closures.length && !requirements.length) || Boolean(hypothesis?.clarification_questions.length)}>Run simulation</Button></div>
    </ValidatedForm>}
    {result && stale && <p className="inline-error" role="status">This result used version {result.base_version}. The event has changed. Edit or reset the scenario to use the current version.</p>}
    {result && !stale && <section ref={resultSection} tabIndex={-1} className="surface-card section-pad review-content" aria-label="Simulation result">
      <WorkspaceSectionTitle title="Simulation result" icon={GitCompareArrows} action={<Badge tone="verified">Active schedule unchanged</Badge>} />
      {result.search_status === "NO_IMPACT" && <div className="review-decision-summary" role="status"><CheckCircle2 size={18} aria-hidden /><p>No scheduled activity is affected. No recovery changes are needed.</p></div>}
      {result.search_status === "INFEASIBLE" && <div className="review-decision-summary" data-tone="warning" role="status"><AlertTriangle size={18} aria-hidden /><p><strong>No feasible plan.</strong> {result.search_reason}</p></div>}
      {["SEARCH_LIMIT", "SEARCH_ERROR", "MISSING_DATA"].includes(result.search_status ?? "") && <div className="review-decision-summary" data-tone="warning" role="status"><AlertTriangle size={18} aria-hidden /><p>{result.search_reason}</p></div>}
      {result.search_status === "FEASIBLE" && Boolean(result.alternatives?.length) && <p className="field-hint">The recommended option has the lowest disruption score among the verified alternatives shown.</p>}
      <dl className="review-metrics" aria-label="Simulation impact">
        <ReviewMetric label="Affected activities" value={result.affected_activity_ids.length} icon={CalendarDays} />
        <ReviewMetric label="Violations" value={result.validation.violations.length} icon={AlertTriangle} tone="amber" />
        <ReviewMetric label="Base version" value={result.base_version} icon={Activity} tone="blue" />
      </dl>
      <ComparisonTimeline snapshot={snapshot} diff={result.hypothetical_diff} windows={result.outage_windows} />
      {result.explanation && <ReviewExplanation summary={result.explanation.summary} tradeoffs={result.explanation.tradeoffs}
        language={hypothesis?.response_preference?.language} />}
      {result.narration_error && <div role="status" className="soft-card p-3">
        <p>The AI explanation is unavailable. The computed results are available below.</p>
        {result.narration_retry_token && <Button variant="secondary" loading={stage === "explanation"} onClick={() => {
          void perform("explanation", signal => api.narrateScenario(event.id, result.narration_retry_token!, signal), explanation =>
            setResult(previous => previous && { ...previous, explanation, narration_error: null, narration_retry_token: null }));
        }}>Retry AI explanation</Button>}
      </div>}
      {result.affected_activity_ids.length > 0 && <div><h3 className="font-semibold">Directly affected activities</h3><ul className="workspace-activity-chips">{result.affected_activity_ids.map(id => <li key={id}><Badge>{activities.find(row => row.id === id)?.title ?? "Former activity"}</Badge></li>)}</ul></div>}
      <div><DiagnosticList snapshot={snapshot} result={result.validation} /></div>
      {Boolean(result.alternatives?.length) && <div className="review-content">
        <h3 className="font-semibold">Recovery alternatives</h3>
        {result.alternatives?.map((diff, index) => <ReviewDisclosure key={index} title={`${result.alternative_titles?.[index] ?? `Alternative ${index + 1}`}${index === 0 ? " · Recommended" : ""}`}
          preview={result.alternative_impacts?.[index] && <><span>{result.alternative_impacts[index].changed_activities} activities changed</span><span>{result.alternative_impacts[index].absolute_shift_minutes} min total shift</span><span>Score {result.alternative_impacts[index].disruption_score}</span></>}>
          <p className="field-hint">Verified against the reviewed scenario. Remaining violations: 0.</p>
          {result.alternative_impacts?.[index] && <Metrics impact={result.alternative_impacts[index]} />}
          <ComparisonTimeline snapshot={snapshot} diff={diff} windows={result.outage_windows} />
          {diff.length > 0 && <ReviewDisclosure title="Change details"><DiffTable snapshot={snapshot} diff={diff} /></ReviewDisclosure>}
          {Boolean(result.alternative_tradeoffs?.[index]?.length) && <ReviewDisclosure title="Trade-offs against the recommended option"><ul className="list-disc pl-5">
            {result.alternative_tradeoffs?.[index].map(line => <li key={line}>{line}</li>)}
          </ul></ReviewDisclosure>}
        </ReviewDisclosure>)}
      </div>}
      <ReviewDisclosure title="Scenario details">
        {result.hypothetical_diff.length > 0 && result.hypothetical_impact && <Metrics impact={result.hypothetical_impact} />}
        {Object.entries(result.effective_capacity ?? {}).map(([key, windows]) => <div key={key}>
          <h3 className="font-semibold">Effective availability · {resources.find(row => row.id === key)?.name}</h3>
          <ul className="list-disc pl-5">{windows.map(([from, to, units]) => <li key={from}>
            {formatDate(from, event.timezone)} · {formatTime(from, event.timezone)} to {formatDate(to, event.timezone)} · {formatTime(to, event.timezone)} · {units} {units === 1 ? "unit" : "units"} available
          </li>)}</ul>
        </div>)}
        <DiffTable snapshot={snapshot} diff={result.hypothetical_diff} />
      </ReviewDisclosure>
    </section>}
  </>;
}
