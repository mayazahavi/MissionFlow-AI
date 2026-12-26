import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import type { ComponentPropsWithRef } from "react";

import { cn } from "../../lib/utils";
import { ActionHint } from "./ActionHint";

const buttonVariants = cva(
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors disabled:pointer-events-none",
  {
    variants: {
      variant: {
        primary:
          "bg-[var(--action)] text-white hover:bg-[var(--action-hover)]",
        secondary:
          "border border-[var(--border)] bg-[var(--surface)] text-[var(--midnight)] hover:border-[var(--action-border)] hover:bg-[var(--action-wash)]",
        dark: "bg-[var(--midnight)] text-white hover:bg-[var(--midnight-2)]",
        ghost: "bg-transparent text-[var(--muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--midnight)]",
        danger: "bg-[var(--conflict)] text-white hover:bg-[#872637]",
      },
      size: {
        sm: "min-h-9 rounded-lg px-3 text-[.82rem]",
        md: "min-h-10 px-4",
        lg: "min-h-11 rounded-[10px] px-5 text-sm",
        icon: "size-11 p-0",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

type ButtonProps = ComponentPropsWithRef<"button"> &
  VariantProps<typeof buttonVariants> & {
    loading?: boolean;
    hint?: string;
  };

export function Button({
  className,
  variant,
  size,
  loading,
  hint,
  children,
  disabled,
  ...props
}: ButtonProps) {
  const button = (
    <button
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  );
  return hint ? <ActionHint text={hint}>{button}</ActionHint> : button;
}

