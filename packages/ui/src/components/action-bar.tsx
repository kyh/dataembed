"use client";

import { Toolbar as ToolbarPrimitive } from "@base-ui/react/toolbar";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { XIcon } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { Button } from "@repo/ui/components/button";
import { cn } from "cn";

/**
 * A floating toolbar for bulk actions on a selection, pinned to the bottom (or top) center of
 * the viewport. Renders nothing while closed; Escape and `ActionBarClose` ask to close it via
 * `onOpenChange(false)`, which is where callers clear their selection.
 */
interface ActionBarContextValue {
  onOpenChange?: (open: boolean) => void;
}

const ActionBarContext = React.createContext<ActionBarContextValue>({});

type ActionBarProps = ToolbarPrimitive.Root.Props & {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: "bottom" | "top";
  /** Distance in px from the viewport edge. */
  sideOffset?: number;
  /** Portal target; defaults to `document.body`. */
  container?: HTMLElement | null;
};

const ActionBar = ({
  open,
  onOpenChange,
  side = "bottom",
  sideOffset = 16,
  container,
  className,
  style,
  ...props
}: ActionBarProps) => {
  const isHydrated = useIsHydrated();
  const context = React.useMemo(() => ({ onOpenChange }), [onOpenChange]);

  React.useEffect(() => {
    if (!open || !onOpenChange) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        onOpenChange(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  if (!open || !isHydrated) {
    return null;
  }

  return createPortal(
    <ActionBarContext value={context}>
      <ToolbarPrimitive.Root
        data-slot="action-bar"
        data-side={side}
        className={cn(
          "fixed left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-lg border bg-popover px-2 py-1.5 text-sm text-popover-foreground shadow-lg duration-200 animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-bottom-4 data-[side=top]:slide-in-from-top-4 motion-reduce:animate-none",
          className,
        )}
        style={{ ...(side === "top" ? { top: sideOffset } : { bottom: sideOffset }), ...style }}
        {...props}
      />
    </ActionBarContext>,
    container ?? document.body,
  );
};

/** The "N selected" chip, usually followed by `ActionBarClose`. */
const ActionBarSelection = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="action-bar-selection"
    className={cn(
      "flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm font-medium whitespace-nowrap tabular-nums",
      className,
    )}
    {...props}
  />
);

const ActionBarGroup = ({ className, ...props }: ToolbarPrimitive.Group.Props) => (
  <ToolbarPrimitive.Group
    data-slot="action-bar-group"
    className={cn("flex items-center gap-1", className)}
    {...props}
  />
);

const ActionBarItem = ({
  className,
  render,
  ...props
}: ToolbarPrimitive.Button.Props & { render?: React.ReactElement }) => (
  <ToolbarPrimitive.Button
    data-slot="action-bar-item"
    className={className}
    render={render ?? <Button variant="secondary" size="sm" />}
    {...props}
  />
);

const ActionBarClose = ({ className, onClick, ...props }: ToolbarPrimitive.Button.Props) => {
  const { onOpenChange } = React.use(ActionBarContext);
  return (
    <ToolbarPrimitive.Button
      data-slot="action-bar-close"
      aria-label="Clear selection"
      className={cn(
        "rounded-sm opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-3.5",
        className,
      )}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          onOpenChange?.(false);
        }
      }}
      {...props}
    >
      <XIcon />
    </ToolbarPrimitive.Button>
  );
};

const ActionBarSeparator = ({ className, ...props }: ToolbarPrimitive.Separator.Props) => (
  <ToolbarPrimitive.Separator
    data-slot="action-bar-separator"
    className={cn("h-5 w-px shrink-0 bg-border", className)}
    {...props}
  />
);

export {
  ActionBar,
  ActionBarClose,
  ActionBarGroup,
  ActionBarItem,
  ActionBarSelection,
  ActionBarSeparator,
};
export type { ActionBarProps };
