import * as RxPopover from "@radix-ui/react-popover";
import * as React from "react";

import { cn } from "../lib/cn";
import { TOKENS } from "../tokens/tokens";

export const Popover = RxPopover.Root;
export const PopoverTrigger = RxPopover.Trigger;
export const PopoverAnchor = RxPopover.Anchor;
export const PopoverClose = RxPopover.Close;
export const PopoverPortal = RxPopover.Portal;

export const PopoverContent = React.forwardRef<
  React.ComponentRef<typeof RxPopover.Content>,
  React.ComponentPropsWithoutRef<typeof RxPopover.Content>
>(
  (
    {
      className,
      align = "center",
      sideOffset = TOKENS.size.popoverOffset,
      collisionPadding = 8,
      ...props
    },
    ref,
  ) => (
    <RxPopover.Portal>
      <RxPopover.Content
        ref={ref}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          "z-50 rounded-md p-popover-p",
          "bg-surface-3 border border-border-strong text-text-primary shadow-popover",
          "font-sans outline-none",
          className,
        )}
        {...props}
      />
    </RxPopover.Portal>
  ),
);
PopoverContent.displayName = "PopoverContent";
