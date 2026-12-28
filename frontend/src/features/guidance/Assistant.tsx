import { ArrowUp, ArrowUpRight, CircleAlert, CornerDownLeft, RotateCcw, Sparkles, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { ActionHint } from "../../components/ui/ActionHint";
import { Dialog } from "../../components/ui/Dialog";
import { api, ApiError } from "../../lib/api";
import type { AssistantAnswer, EventSummary } from "../../lib/types";
import type { Guide } from "./Guide";
import "./assistant.css";

export type Message = AssistantAnswer & { question: string };

const destinations = {
  events: "My Events", create: "Create Event", overview: "Overview",
  schedule: "Schedule", resources: "Resources", incidents: "Incidents",
  simulations: "Simulations", history: "History", settings: "Settings",
};

function NextStep({ target, event, close }: {
  target: AssistantAnswer["destination"]; event?: EventSummary; close: () => void;
}) {
  const { pathname } = useLocation();
  if (target === "none" || !Object.hasOwn(destinations, target)) return null;
  const path = target === "events" ? "/events" : target === "create" ? "/events/new"
    : event ? "/events/" + event.id + "/" + target : null;
  return path && path !== pathname && <Link onClick={close} to={path} className="assistant-link">
    Open {destinations[target]} <ArrowUpRight size={15} aria-hidden />
  </Link>;
}

export function AssistantButton({ guide, event, messages, setMessages }: {
  guide: Guide;
  event?: EventSummary;
  messages: Message[];
  setMessages: (messages: Message[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const questions = [
    "What should I do on this page?",
    event ? "What needs attention in this event?" : "Which of my events are ready?",
    event ? "How do I check my schedule?" : "How do I create an event with AI?",
  ];

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const log = transcript.current;
    if (open && log) log.scrollTop = log.scrollHeight;
  }, [open, messages, pending, error]);

  function stop() {
    request.current?.abort();
    request.current = null;
    if (pending) setInput(pending);
    setPending("");
  }

  function toggle(visible: boolean) {
    if (!visible) stop();
    setOpen(visible);
  }

  async function send(text: string) {
    const question = text.trim();
    if (!question || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setInput("");
    setPending(question);
    try {
      const response = await api.askAssistant({
        question, page: guide.title, event_id: event?.id,
        guide: [guide.intro, ...guide.steps.map(([title, step]) => title + " — " + step)].join("\n").slice(0, 1800),
        history: messages.slice(-3).map(({ question, answer }) => ({ question, answer })),
      }, controller.signal);
      if (!controller.signal.aborted) setMessages([...messages, { question, ...response }]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setInput(question);
      if (err instanceof ApiError && err.code === "AI_PROVIDER_ERROR") {
        setError("Gemini is temporarily unavailable. Your question is saved below. Try again shortly.");
      } else {
        setError(err instanceof ApiError ? err.message : "Couldn’t get an answer. Please try again.");
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending("");
        composer.current?.focus({ preventScroll: true });
      }
    }
  }

  function clear() {
    setMessages([]);
    setInput("");
    setError("");
    composer.current?.focus();
  }

  return <>
    <ActionHint side="bottom" text="Ask about this page, your events or what to do next.">
      <button type="button" className="guide-trigger assistant-trigger" aria-label="Ask AI"
        aria-haspopup="dialog" aria-expanded={open} onClick={() => toggle(true)}>
        <Sparkles size={17} aria-hidden /><span>Ask AI</span>
      </button>
    </ActionHint>
    <Dialog open={open} onOpenChange={toggle} placement="side" title="MissionFlow Assistant"
      description={guide.title} className="assistant-panel"
      onOpenAutoFocus={e => { e.preventDefault(); composer.current?.focus(); }}>
      <div className="assistant-context">
        <span dir="auto">{event?.name ?? "Your workspace"}</span>
        {event && <span className="assistant-status">{event.status.toLowerCase()}</span>}
        {messages.length > 0 && <button type="button" disabled={!!pending} onClick={clear}
          aria-label="Clear conversation" title="Clear conversation"><Trash2 size={16} aria-hidden /></button>}
      </div>
      <div className="assistant-log" ref={transcript} role="log" aria-label="Conversation" aria-live="polite">
        {!messages.length && !pending && !error && <div className="assistant-welcome">
          <div className="assistant-mark"><Sparkles size={25} aria-hidden /></div>
          <h3>How can I help?</h3>
          <p>Ask about this screen or your events in English or Hebrew.</p>
          <div className="assistant-prompts">
            {questions.map(question => <button key={question} type="button" onClick={() => void send(question)}>
              {question}<ArrowUpRight size={17} aria-hidden />
            </button>)}
          </div>
        </div>}
        {messages.map(({ question, answer, destination }, index) => <div key={index} className="assistant-turn">
          <div className="assistant-question" dir="auto">{question}</div>
          <div className="assistant-answer">
            <span className="assistant-mark"><Sparkles size={15} aria-hidden /></span>
            <div><p dir="auto">{answer}</p><NextStep target={destination} event={event} close={() => toggle(false)} /></div>
          </div>
        </div>)}
        {pending && <>
          <div className="assistant-question" dir="auto">{pending}</div>
          <div className="assistant-thinking" role="status"><Sparkles size={16} aria-hidden /> Preparing your answer…</div>
        </>}
        {error && <div className="assistant-error" role="alert">
          <CircleAlert size={18} aria-hidden /><span>{error}</span>
        </div>}
      </div>
      <form className="assistant-form" onSubmit={e => { e.preventDefault(); void send(input); }}>
        <div className="assistant-composer">
          <textarea ref={composer} rows={2} dir="auto" maxLength={800} aria-label="Ask a question"
            placeholder="Ask a question…" value={input} readOnly={!!pending}
            onChange={e => { setInput(e.target.value); setError(""); }}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(input);
              }
            }} />
          {pending ? <button type="button" aria-label="Stop waiting" onClick={stop}><Square size={16} fill="currentColor" aria-hidden /></button>
            : <button type="submit" disabled={!input.trim()} aria-label={error ? "Retry question" : "Send question"}>
              {error ? <RotateCcw size={18} aria-hidden /> : <ArrowUp size={20} aria-hidden />}
            </button>}
        </div>
        <div className="assistant-note">
          <span>Read-only · One AI request per question</span>
          <span><CornerDownLeft size={13} aria-hidden /> Send</span>
        </div>
      </form>
    </Dialog>
  </>;
}
