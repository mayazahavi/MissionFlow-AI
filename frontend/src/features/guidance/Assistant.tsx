import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp, ArrowUpRight, CalendarDays, CircleAlert, Compass, CornerDownLeft, ListChecks,
  MessagesSquare, Plus, RotateCcw, ShieldCheck, Sparkles, Square,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { ActionHint } from "../../components/ui/ActionHint";
import { Dialog } from "../../components/ui/Dialog";
import { api, ApiError } from "../../lib/api";
import type { AssistantAnswer, AssistantConversation, AssistantHistory, EventSummary } from "../../lib/types";
import { useAuth } from "../auth/AuthContext";
import { ConversationList } from "./ConversationList";
import type { Guide } from "./Guide";
import "./assistant.css";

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

export function AssistantButton({ guide, event, selected, select }: {
  guide: Guide;
  event?: EventSummary;
  selected?: string | null;
  select: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [showList, setShowList] = useState(false);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const { user } = useAuth();
  const cache = useQueryClient();
  const scope = ["assistant", user?.id, event?.id] as const;
  const list = useQuery({
    queryKey: scope, enabled: open, staleTime: 0,
    queryFn: ({ signal }) => api.conversations(event?.id, signal),
  });
  const active = selected === undefined ? list.data?.[0]?.id : selected ?? undefined;
  const detail = useQuery({
    queryKey: [...scope, active], enabled: open && !!active, staleTime: 0,
    queryFn: ({ signal }) => api.conversation(active!, event?.id, signal),
  });
  const messages = detail.data?.messages ?? [];
  const loading = list.isLoading || detail.isLoading;
  const loadError = list.error ?? detail.error;
  const questions = [
    [Compass, "What should I do on this page?"],
    [ListChecks, event ? "What needs attention in this event?" : "Which of my events are ready?"],
    [event ? CalendarDays : Plus, event ? "How do I check my schedule?" : "How do I create an event with AI?"],
  ] as const;

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const log = transcript.current;
    if (open && log) log.scrollTop = log.scrollHeight;
  }, [open, detail.data, pending, error]);

  function stop() {
    request.current?.abort();
    request.current = null;
    if (pending) setInput(pending);
    setPending("");
  }

  function toggle(visible: boolean) {
    if (!visible) stop();
    setShowList(false);
    setOpen(visible);
  }

  function choose(id: string | null) {
    setInput("");
    setError("");
    setShowList(false);
    select(id);
  }

  async function remove(id: string) {
    await api.deleteConversation(id, event?.id);
    if (id === active) choose(null);
    cache.setQueryData<AssistantConversation[]>(scope, rows => rows?.filter(row => row.id !== id));
    cache.removeQueries({ queryKey: [...scope, id], exact: true });
  }

  async function send(text: string) {
    const question = text.trim();
    if (!question || request.current || loading || loadError) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setInput("");
    setPending(question);
    try {
      const response = await api.askAssistant({
        question, page: guide.title, event_id: event?.id,
        guide: [guide.intro, ...guide.steps.map(([title, step]) => title + " — " + step)].join("\n").slice(0, 1800),
        conversation_id: active, base_version: detail.data?.version ?? 0,
      }, controller.signal);
      if (controller.signal.aborted) return;
      const { conversation, answer, destination } = response;
      cache.setQueryData<AssistantHistory>([...scope, conversation.id], {
        ...conversation, messages: [...messages, { question, answer, destination }],
      });
      cache.setQueryData<AssistantConversation[]>(scope, rows =>
        [conversation, ...(rows ?? []).filter(row => row.id !== conversation.id)]);
      select(conversation.id);
    } catch (err) {
      if (controller.signal.aborted) return;
      setInput(question);
      if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        setError("The conversation changed. Check the latest messages before sending again.");
        void cache.invalidateQueries({ queryKey: scope });
      } else if (err instanceof ApiError && err.code === "AI_PROVIDER_ERROR") {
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

  return <>
    <ActionHint side="bottom" text="Ask about this page, your events or what to do next.">
      <button type="button" className="guide-trigger assistant-trigger" aria-label="Ask AI"
        aria-haspopup="dialog" aria-expanded={open} onClick={() => toggle(true)}>
        <Sparkles size={17} aria-hidden /><span>Ask AI</span>
      </button>
    </ActionHint>
    <Dialog open={open} onOpenChange={toggle} placement="side"
      title={<><span className="assistant-emblem"><Sparkles size={23} aria-hidden /></span>MissionFlow Assistant</>}
      description={guide.title} className="assistant-panel"
      onOpenAutoFocus={e => { e.preventDefault(); composer.current?.focus(); }}>
      <div className="assistant-layout" data-list-open={showList}>
      <ConversationList chats={list.data ?? []} active={active} disabled={!!pending} choose={choose}
        remove={remove} hide={() => setShowList(false)} />
      <div className="assistant-chat">
      <div className="assistant-context">
        <button type="button" className="assistant-chats-toggle" aria-label="Show conversations"
          disabled={!!pending} onClick={() => setShowList(true)}>
          <MessagesSquare size={17} aria-hidden /> Chats
        </button>
        <span className="assistant-scope" dir="auto">{event?.name ?? "Your workspace"}</span>
        {event && <span className="assistant-status">{event.status.toLowerCase()}</span>}
      </div>
      <div className="assistant-log" ref={transcript} role="log" aria-label="Conversation" aria-live="polite">
        {loading && <div role="status" className="assistant-thinking">Loading conversations…</div>}
        {loadError && <div role="alert" className="assistant-error">
          <span>Couldn’t load this conversation.</span>
          <button type="button" onClick={() => void cache.invalidateQueries({ queryKey: scope })}>Retry</button>
        </div>}
        {!loading && !loadError && !messages.length && !pending && !error && <div className="assistant-welcome">
          <h3>How can I help?</h3>
          <p>Ask in English or Hebrew.</p>
          <div className="assistant-prompts">
            {questions.map(([Icon, question]) => <button key={question} type="button" onClick={() => void send(question)}>
              <span><Icon size={18} aria-hidden /></span>{question}<ArrowUpRight size={16} aria-hidden />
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
            : <button type="submit" disabled={!input.trim() || loading || !!loadError} aria-label={error ? "Retry question" : "Send question"}>
              {error ? <RotateCcw size={18} aria-hidden /> : <ArrowUp size={20} aria-hidden />}
            </button>}
        </div>
        <div className="assistant-note">
          <span><ShieldCheck size={14} aria-hidden /> Private · One AI request per question</span>
          <span><CornerDownLeft size={13} aria-hidden /> Send</span>
        </div>
      </form>
      </div>
      </div>
    </Dialog>
  </>;
}
