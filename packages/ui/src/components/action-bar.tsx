"use client";

import { Toolbar as ToolbarPrimitive } from "@base-ui/react/toolbar";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { Button } from "@repo/ui/components/button";
import { XIcon } from "lucide-react";
import { AnimatePresence, domAnimation, LazyMotion, MotionConfig } from "motion/react";
import * as m from "motion/react-m";
import * as React from "react";
import { createPortal } from "react-dom";

interface ActionBarContextValue {
  onOpenChange?: (open: boolean) => void;
}

const ActionBarContext = React.createContext<ActionBarContextValue>({});

const ARRIVE = { duration: 0.32, ease: [0.22, 1, 0.36, 1] } as const;
const LEAVE = { duration: 0.16, ease: [0.4, 0, 1, 1] } as const;
const AWAY = { filter: "blur(3px)", opacity: 0, scale: 0.97, y: 14 };

interface ActionBarProps {
  "aria-label": string;
  children: React.ReactNode;
  "data-grid-popover"?: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * A floating toolbar for bulk actions on a selection, above the chat bar. `open` while there is a
 * selection: it rises in, and sinks away with what it last said. Escape and `ActionBarClose` ask
 * to close it via `onOpenChange(false)`, which is where callers clear their selection.
 */
const ActionBar = ({ children, onOpenChange, open, ...props }: ActionBarProps) => {
  const isHydrated = useIsHydrated();
  const context = React.useMemo(() => ({ onOpenChange }), [onOpenChange]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the document's keydown listener: Escape asks to close the bar wherever focus is
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (open && event.key === "Escape" && !event.defaultPrevented) {
        onOpenChange(false);
      }
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onOpenChange, open]);

  if (!isHydrated) {
    return null;
  }

  return createPortal(
    <LazyMotion features={domAnimation}>
      <MotionConfig reducedMotion="user">
        <ActionBarContext value={context}>
          <AnimatePresence>
            {open ? (
              <ToolbarPrimitive.Root
                key="bar"
                data-slot="action-bar"
                className="fixed bottom-[calc(var(--control)+2.5rem+env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-(--pop-radius) bg-popover p-1.5 text-(length:--ui-text) text-popover-foreground shadow-pop"
                render={
                  <m.div
                    initial={AWAY}
                    animate={{ filter: "blur(0px)", opacity: 1, scale: 1, y: 0 }}
                    exit={{ ...AWAY, transition: LEAVE }}
                    transition={ARRIVE}
                  />
                }
                {...props}
              >
                {children}
              </ToolbarPrimitive.Root>
            ) : null}
          </AnimatePresence>
        </ActionBarContext>
      </MotionConfig>
    </LazyMotion>,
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
