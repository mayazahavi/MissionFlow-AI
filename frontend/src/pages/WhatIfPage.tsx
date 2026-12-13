import { DateTimeField } from "../components/DateTimeField";
import { ValidatedForm } from "../components/ValidatedForm";
import { ComparisonTimeline } from "../components/ComparisonTimeline";
import { Clock, FlaskConical, GitCompareArrows, Plus, Sparkles } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { AIToolHeader, DiagnosticList, DiffTable, Failure, ReviewDisclosure, ReviewExplanation, Stepper, WorkspaceBanner, WorkspaceSectionTitle } from "../components/WorkspaceUI";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { useWorkspace } from "../features/events/WorkspaceContext";
import { api } from "../lib/api";
import { summarizePlanningRules } from "../lib/planningRules";
import type { Hypothesis, SimulationResult, Unavailability } from "../lib/types";
import { localInput, timezoneISO } from "../lib/utils";

export function WhatIfPage() {
  const { snapshot } = useWorkspace();
  const { event, resources, activities } = snapshot;
  const [text, setText] = useState("");
  const [hypothesis, setHypothesis] = useState<Hypothesis>();
  const [baseVersion, setBaseVersion] = useState(0);
  const [closures, setClosures] = useState<Unavailability[]>([]);
  const [changes, setChanges] = useState<Hypothesis["changes"]>([]);
  const [manual, setManual] = useState(false);
  const [clarified, setClarified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [result, setResult] = useState<SimulationResult>();
  const requirements = summarizePlanningRules(hypothesis?.planning_rules, event.timezone,
    id => activities.find(row => row.id === id)?.title ?? "Missing activity",
    id => resources.find(row => row.id === id)?.name ?? "Missing room");
  useEffect(() => { toast.dismiss(); }, []);
  useEffect(() => { if (result) window.scrollTo({ top: 0, left: 0, behavior: "instant" }); }, [result]);

  async function interpret(form: FormEvent) {
    form.preventDefault();
    if (busy) return;
    setError(null); setBusy(true); setResult(undefined); setClarified(false);
    try {
      const response = await api.interpretScenario(event.id, text);
      setHypothesis(response.hypothesis); setBaseVersion(response.base_version); setManual(false);
      setClosures(response.hypothesis.unavailability.map(row => ({ ...row, starts_at: localInput(row.starts_at, event.timezone), ends_at: localInput(row.ends_at, event.timezone) })));
      setChanges(response.hypothesis.changes.map(row => ({ ...row, starts_at: localInput(row.starts_at, event.timezone), ends_at: localInput(row.ends_at, event.timezone) })));
    } catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  async function run(form: FormEvent) {
    form.preventDefault();
    if (busy) return;
    setError(null); setBusy(true); setResult(undefined);
    try {
      const unavailability = closures.map(row => ({
        ...row, starts_at: timezoneISO(row.starts_at, event.timezone), ends_at: timezoneISO(row.ends_at, event.timezone),
      }));
      const typedChanges = changes.map(row => ({
        ...row, starts_at: row.starts_at ? timezoneISO(row.starts_at, event.timezone) : undefined,
        ends_at: row.ends_at ? timezoneISO(row.ends_at, event.timezone) : undefined,
      }));
      const scenario = { base_version: manual ? event.version : baseVersion, hypothesis: {
        changes: typedChanges, unavailability, clarification_questions: [], planning_rules: hypothesis?.planning_rules,
      } };
      setResult(await api.simulate(event.id, scenario));
    } catch (caught) { setError(caught); } finally { setBusy(false); }
  }

  function reset() {
    setText(""); setHypothesis(undefined); setResult(undefined); setError(null); setManual(false); setClosures([]); setChanges([]);
  }

  const scenarioInput = <ValidatedForm className="grid gap-3" onSubmit={interpret}>
      <AIToolHeader title="AI scenario simulator" />
      <label><span className="field-label">What would you like to simulate?</span><textarea className="field-textarea" required minLength={3} maxLength={5000}
        dir="auto" rows={3} placeholder="If Main Hall becomes unavailable on the event day from 11:00 to 14:00…" value={text} onChange={e => setText(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2"><Button type="submit" className="ai-button" loading={busy && !hypothesis && !manual}><Sparkles size={17} />Review AI hypothesis</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={click => {
          click.preventDefault();
          setManual(true); setHypothesis(undefined); setResult(undefined); setError(null); setChanges([]);
          setClosures([{ resource_id: "", starts_at: "", ends_at: "" }]);
        }}>Manual room closure</Button></div>
    </ValidatedForm>;
  return <>
    <WorkspaceBanner icon={FlaskConical} title="Simulations"
      action={result ? <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={() => setResult(undefined)}>Edit scenario</Button><Button onClick={reset}>New scenario</Button></div> :
      (hypothesis || text || manual) && <Button variant="secondary" disabled={busy} onClick={reset}>Reset scenario</Button>} />
    <div className={result ? "workspace-steps" : "workspace-steps narrow-form"}><Stepper steps={["Describe", "Review hypothesis", "Results"]} current={result ? 2 : hypothesis || manual ? 1 : 0} /></div>
    {!result && (hypothesis || manual ? <div className="narrow-form">
      <ReviewDisclosure title="Edit scenario description">{scenarioInput}</ReviewDisclosure>
    </div> : <section className="surface-card section-pad ai-tool-panel narrow-form">{scenarioInput}</section>)}
    <Failure error={error} />
    {!result && (hypothesis || manual) && <ValidatedForm className="surface-card section-pad narrow-form workspace-review-card grid gap-3 mt-3" onSubmit={run}>
      <WorkspaceSectionTitle title="Review hypothetical changes" icon={GitCompareArrows} />
      <div className="workspace-review-meta"><Badge tone="action">Simulation only</Badge><span className="workspace-inline-meta"><Clock size={15} aria-hidden />{event.timezone}</span></div>
      {requirements.length > 0 && <section className="workspace-context-note">
        <h3 className="font-semibold">Hypothetical requirements</h3>
        <ul className="list-disc ps-5">{requirements.map((line, index) => <li key={index}>{line}</li>)}</ul>
      </section>}
      {hypothesis?.clarification_questions.length ? <div className="soft-card p-3"><p>Answer in the description or correct the hypothesis below.</p><ul className="list-disc pl-5">{hypothesis.clarification_questions.map(q => <li key={q}>{q}</li>)}</ul>
        <label className="check-line mt-3"><input type="checkbox" checked={clarified} onChange={e => setClarified(e.target.checked)} />I resolved these questions in the scenario shown below</label></div> : null}
      {closures.map((row, index) => {
        const equipment = resources.find(item => item.id === row.resource_id && item.kind === "EQUIPMENT");
        return <fieldset className="edit-row field-grid" key={index} disabled={busy}><legend>Resource unavailability</legend>
        <label className="field-wide"><span className="field-label">Resource</span><select aria-label="Resource" className="field-select" required value={row.resource_id}
          onChange={e => setClosures(values => values.map((v,i) => i === index ? {
            ...v, resource_id: e.target.value, unavailable_quantity: null, unit_numbers: [],
          } : v))}>
          <option value="">Choose resource</option>{resources.filter(r => r.is_active).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        {(["starts_at", "ends_at"] as const).map(key => <DateTimeField key={key} label={key === "starts_at" ? "From" : "Until"}
          includeTime required value={row[key]} onChange={next => setClosures(values => values.map((v,i) => i === index ? { ...v, [key]: next } : v))} />)}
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
          includeTime value={row[key] ?? ""} onChange={next => setChanges(values => values.map((v,i) => i === index ? { ...v, [key]: next } : v))} />)}
        <label><span className="field-label">New room</span><select className="field-select" value={row.room_id ?? ""}
          onChange={e => setChanges(values => values.map((v,i) => i === index ? { ...v, room_id: e.target.value || undefined } : v))}>
          <option value="">Keep current room</option>{resources.filter(r => r.is_active && r.kind === "ROOM").map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <Button type="button" variant="ghost" onClick={() => setChanges(values => values.filter((_, i) => i !== index))}>Remove change</Button>
      </fieldset>)}
      <div className="flex flex-wrap gap-2"><Button type="button" variant="secondary" onClick={() => setClosures(rows => [...rows, { resource_id: "", starts_at: "", ends_at: "" }])}><Plus size={16} />Add outage</Button>
        <Button type="button" variant="secondary" onClick={() => setChanges(rows => [...rows, { activity_id: "" }])}><Plus size={16} />Add activity change</Button></div>
      {!manual && baseVersion !== event.version && <p className="inline-error">Event version changed. Interpret the description again.</p>}
      <div><Button type="submit" loading={busy} disabled={(!manual && baseVersion !== event.version) || (!changes.length && !closures.length && !requirements.length) || Boolean(hypothesis?.clarification_questions.length && !clarified)}>Run simulation</Button></div>
    </ValidatedForm>}
    {result && <section className="surface-card section-pad review-content">
      <WorkspaceSectionTitle title="Simulation result" icon={GitCompareArrows} action={<Badge tone="verified">Active schedule unchanged</Badge>} />
      <ComparisonTimeline snapshot={snapshot} diff={result.hypothetical_diff} windows={result.outage_windows} />
      {result.explanation && <ReviewExplanation summary={result.explanation.summary} tradeoffs={result.explanation.tradeoffs} />}
      {result.narration_error && <p className="inline-error">The AI explanation is unavailable. You can still review the computed results.</p>}
      <dl className="review-metrics">
        <div><dt>Affected activities</dt><dd>{result.affected_activity_ids.length}</dd></div>
        <div><dt>Violations</dt><dd>{result.validation.violations.length}</dd></div>
        <div><dt>Base version</dt><dd>{result.base_version}</dd></div>
      </dl>
      <div><DiagnosticList snapshot={snapshot} result={result.validation} /></div>
      {result.search_status && result.search_status !== "FEASIBLE" && <p className="muted">{result.search_reason ?? "No verified alternative was found."}</p>}
      {Boolean(result.alternatives?.length) && <div className="review-content">
        <h3 className="font-semibold">Recovery alternatives</h3>
        {result.alternatives?.map((diff, index) => <ReviewDisclosure key={index} title={result.alternative_titles?.[index] ?? `Alternative ${index + 1}`}>
          <ComparisonTimeline snapshot={snapshot} diff={diff} windows={result.outage_windows} />
          {diff.length > 0 && <ReviewDisclosure title="Change details"><DiffTable snapshot={snapshot} diff={diff} /></ReviewDisclosure>}
        </ReviewDisclosure>)}
      </div>}
      <ReviewDisclosure title="Scenario details">
        {result.affected_activity_ids.length > 0 && <div><h3 className="font-semibold">Affected activities</h3><ul className="workspace-activity-chips">{result.affected_activity_ids.map(id => <li key={id}><Badge>{activities.find(row => row.id === id)?.title ?? "Former activity"}</Badge></li>)}</ul></div>}
        <DiffTable snapshot={snapshot} diff={result.hypothetical_diff} />
      </ReviewDisclosure>
    </section>}
  </>;
}
