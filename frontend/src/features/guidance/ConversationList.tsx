import { MessageSquare, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/Button";
import { Dialog } from "../../components/ui/Dialog";
import type { AssistantConversation } from "../../lib/types";

export function ConversationList({ chats, active, disabled, choose, remove, hide }: {
  chats: AssistantConversation[];
  active?: string;
  disabled: boolean;
  choose: (id: string | null) => void;
  remove: (id: string) => Promise<void>;
  hide: () => void;
}) {
  const [target, setTarget] = useState<AssistantConversation>();
  const [deleting, setDeleting] = useState(false);
  const [failure, setFailure] = useState("");

  async function confirmDelete() {
    if (!target || deleting) return;
    setDeleting(true);
    setFailure("");
    try {
      await remove(target.id);
      setTarget(undefined);
    } catch {
      setFailure("Couldn’t delete this conversation. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  return <aside className="assistant-list" aria-label="Saved conversations">
    <div className="assistant-list-header">
      <h3>Conversations</h3>
      <button className="assistant-list-close" type="button" aria-label="Close conversations" onClick={hide}>
        <X size={18} aria-hidden />
      </button>
    </div>
    <Button size="sm" variant="secondary" onClick={() => choose(null)} disabled={disabled}>
      <Plus size={16} aria-hidden /> New chat
    </Button>
    <div className="assistant-list-rows">
      {!chats.length && <p>Conversations appear here after your first reply.</p>}
      {chats.map(chat => <div className="assistant-list-row" key={chat.id} data-active={chat.id === active}>
        <button type="button" aria-label={chat.title} aria-pressed={chat.id === active} disabled={disabled}
          onClick={() => choose(chat.id)} title={chat.title}>
          <MessageSquare size={15} aria-hidden />
          <span className="assistant-chat-label">
            <span dir="auto">{chat.title}</span>
            <time dateTime={chat.updated_at}>{new Date(chat.updated_at).toLocaleString("en-GB", {
              month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
            })}</time>
          </span>
        </button>
        <button type="button" disabled={disabled} aria-label={"Delete " + chat.title} title="Delete conversation"
          onClick={() => { setFailure(""); setTarget(chat); }}>
          <Trash2 size={15} aria-hidden />
        </button>
      </div>)}
    </div>
    <Dialog open={Boolean(target)} onOpenChange={open => { if (!open && !deleting) setTarget(undefined); }}
      title="Delete conversation?" description="This permanently deletes all messages in this chat."
      className="assistant-delete">
      <p dir="auto">{target?.title}</p>
      {failure && <p role="alert" className="assistant-error">{failure}</p>}
      <div className="assistant-delete-actions">
        <Button variant="secondary" disabled={deleting} onClick={() => setTarget(undefined)}>Cancel</Button>
        <Button variant="danger" loading={deleting} onClick={() => void confirmDelete()}>Delete chat</Button>
      </div>
    </Dialog>
  </aside>;
}
