"use client";

import { Toolbar as ToolbarPrimitive } from "@base-ui/react/toolbar";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { Button } from "@repo/ui/components/button";
import { XIcon } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

interface ActionBarContextValue {
  onOpenChange?: (open: boolean) => void;
}

const ActionBarContext = React.createContext<ActionBarContextValue>({});

type ActionBarProps = ToolbarPrimitive.Root.Props & {
  onOpenChange: (open: boolean) => void;
};

/**
 * A floating toolbar for bulk actions on a selection, pinned to the bottom center of the
 * viewport, above the chat bar. Render it only while there is a selection; Escape and `ActionBarClose` ask to close
 * it via `onOpenChange(false)`, which is where callers clear their selection.
 */
const ActionBar = ({ onOpenChange, ...props }: ActionBarProps) => {
  const isHydrated = useIsHydrated();
  const context = React.useMemo(() => ({ onOpenChange }), [onOpenChange]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the document's keydown listener: Escape asks to close the bar wherever focus is
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        onOpenChange(false);
      }
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onOpenChange]);

  if (!isHydrated) {
    return null;
  }

  return createPortal(
    <ActionBarContext value={context}>
      <ToolbarPrimitive.Root
        data-slot="action-bar"
        className="fixed bottom-[calc(var(--control)+2.5rem+env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-(--pop-radius) bg-popover p-1.5 text-(length:--ui-text) text-popover-foreground shadow-pop duration-220 ease-enter animate-in fade-in-0 zoom-in-96 slide-in-from-bottom-4"
        {...props}
      />
    </ActionBarContext>,
    document.body,
  );
};

/** The "N selected" chip, usually followed by `ActionBarClose`. */
const ActionBarSelection = ({ children }: React.PropsWithChildren) => (
  <div
    data-slot="action-bar-selection"
    className="flex items-center gap-1.5 rounded-(--control-radius) bg-fill-hover px-2 py-1 text-sm font-medium whitespace-nowrap tabular-nums"
  >
    {children}
  </div>
);

const ActionBarGroup = ({ children }: React.PropsWithChildren) => (
  <ToolbarPrimitive.Group data-slot="action-bar-group" className="flex items-center gap-1">
    {children}
  </ToolbarPrimitive.Group>
);

const ActionBarItem = ({ ...props }: ToolbarPrimitive.Button.Props) => (
  <ToolbarPrimitive.Button
    data-slot="action-bar-item"
    render={<Button variant="secondary" size="sm" />}
    {...props}
  />
);

const ActionBarClose = () => {
  const { onOpenChange } = React.use(ActionBarContext);

  return (
    <ToolbarPrimitive.Button
      data-slot="action-bar-close"
      aria-label="Clear selection"
      className="rounded-sm opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-3.5"
      onClick={() => onOpenChange?.(false)}
    >
      <XIcon />
    </ToolbarPrimitive.Button>
  );
};

const ActionBarSeparator = () => (
  <ToolbarPrimitive.Separator
    data-slot="action-bar-separator"
    className="h-5 w-px shrink-0 bg-border"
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
