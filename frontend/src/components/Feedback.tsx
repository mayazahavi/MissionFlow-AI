import { AlertTriangle, Inbox, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "./ui/Button";

export function LoadingState({ label = "Loading operational context" }: { label?: string }) {
  return (
    <div className="grid min-h-[360px] place-items-center" role="status">
      <div className="text-center">
        <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl bg-[var(--action-soft)] text-[var(--action-ink)]">
          <span className="size-5 animate-spin rounded-full border-2 border-current border-r-transparent" />
        </div>
        <p className="font-semibold text-[var(--midnight)]">{label}</p>
        <p className="mt-1 text-sm text-[var(--muted)]">Checking the current event version and resources.</p>
      </div>
    </div>
  );
}

export function ErrorState({
  title = "We couldn't load this workspace",
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="surface-card grid min-h-[300px] place-items-center p-8 text-center" role="alert">
      <div>
        <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl bg-[var(--conflict-soft)] text-[var(--conflict)]">
          <AlertTriangle className="size-6" />
        </div>
        <h2 className="display-font text-xl font-bold text-[var(--midnight)]">{title}</h2>
        <p className="mx-auto mt-2 max-w-md leading-6 text-[var(--muted)]">{message}</p>
        {onRetry ? (
          <Button variant="secondary" className="mt-5" onClick={onRetry}>
            <RotateCcw className="size-4" /> Retry
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <div className="surface-card grid min-h-[260px] place-items-center p-8 text-center">
      <div>
        <div className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-[var(--surface-soft)] text-[var(--muted)]">
          <Inbox className="size-5" />
        </div>
        <h2 className="display-font text-lg font-bold text-[var(--midnight)]">{title}</h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[var(--muted)]">{message}</p>
        {action ? <div className="mt-5">{action}</div> : null}
      </div>
    </div>
  );
}

