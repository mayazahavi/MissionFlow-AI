import type { HTMLAttributes } from "react";

import { cn } from "../../lib/utils";

type Tone = "neutral" | "action" | "verified" | "warning" | "conflict" | "blue";

const tones: Record<Tone, string> = {
  neutral: "bg-[var(--surface-soft)] text-[var(--muted)]",
  action: "bg-[var(--action-soft)] text-[var(--action-ink)]",
  verified: "bg-[var(--verified-soft)] text-[var(--verified)]",
  warning: "bg-[var(--warning-soft)] text-[var(--warning)]",
  conflict: "bg-[var(--conflict-soft)] text-[var(--conflict)]",
  blue: "bg-[var(--info-soft)] text-[var(--info)]",
};

export function Badge({
  tone = "neutral",
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex min-h-7 items-center rounded-full px-2.5 text-[.72rem] font-bold tracking-[.04em] uppercase",
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}

