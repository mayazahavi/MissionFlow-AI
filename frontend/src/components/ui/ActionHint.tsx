import * as Tooltip from "@radix-ui/react-tooltip";
import type { ReactElement } from "react";

export function ActionHint({ children, text, label, side = "top" }: {
  children: ReactElement;
  text: string;
  label?: string;
  side?: "top" | "bottom" | "right";
}) {
  return <Tooltip.Root>
    <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal>
      <Tooltip.Content className="action-hint" side={side} sideOffset={9} collisionPadding={12}>
        {label && <strong>{label}</strong>}
        {text}
        <Tooltip.Arrow className="action-hint-arrow" width={13} height={6} />
      </Tooltip.Content>
    </Tooltip.Portal>
  </Tooltip.Root>;
}
