import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useRef, type ReactNode } from "react";

import { cn } from "../../lib/utils";

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  placement = "center",
  onOpenAutoFocus,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: string;
  children: ReactNode;
  className?: string;
  placement?: "center" | "side";
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const opener = useRef<HTMLElement | null>(null);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[#141d31]/40" />
        <DialogPrimitive.Content
          onOpenAutoFocus={event => {
            const focused = document.activeElement;
            opener.current = focused instanceof HTMLElement && focused !== document.body ? focused : null;
            onOpenAutoFocus?.(event);
          }}
          onCloseAutoFocus={event => {
            const trigger = opener.current;
            opener.current = null;
            onCloseAutoFocus?.(event);
            if (!event.defaultPrevented && trigger?.isConnected && !trigger.matches(":disabled")) {
              event.preventDefault();
              trigger.focus({ preventScroll: true });
            }
          }}
          {...(!description && { "aria-describedby": undefined })}
          className={cn(
            "mission-dialog fixed z-50 border border-[var(--border)] bg-[var(--surface)] shadow-2xl",
            placement === "side"
              ? "side-dialog"
              : "left-1/2 top-1/2 w-[min(680px,calc(100%-28px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl",
            className,
          )}
        >
          <div className="dialog-header">
            <DialogPrimitive.Title className="dialog-title display-font">
              {title}
            </DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="dialog-description">
                {description}
              </DialogPrimitive.Description>
            ) : null}
            <DialogPrimitive.Close className="dialog-close" aria-label="Close">
              <X size={19} aria-hidden />
            </DialogPrimitive.Close>
          </div>
          <div className="dialog-body">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

