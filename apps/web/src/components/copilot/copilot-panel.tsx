"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";

import { CopilotChat } from "./copilot-chat";
import { setCopilotOpen, toggleCopilot, useCopilotOpen } from "./copilot-store";

const DESKTOP_QUERY = "(min-width: 768px)";

const subscribeToViewport = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** Docked beside the page from `md` up; a full-height sheet on small screens. */
const useIsDesktop = () =>
  useSyncExternalStore(
    subscribeToViewport,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => true,
  );

/** ⌘J / Ctrl+J opens and closes the copilot from anywhere in the app. */
const useCopilotShortcut = () => {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "j" && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        toggleCopilot();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
};

/**
 * The copilot, docked on the right of every app page. Opened and closed by the header toggle
 * (`CopilotToggle`) or ⌘J; it sends what the page shows (`usePageContext`) with each message.
 */
export const CopilotPanel = () => {
  const open = useCopilotOpen();
  const isDesktop = useIsDesktop();
  useCopilotShortcut();

  if (isDesktop) {
    return open ? (
      <aside
        aria-label="Copilot"
        className="flex w-[22rem] shrink-0 flex-col border-l border-sidebar-border lg:w-[26rem]"
      >
        <CopilotChat />
      </aside>
    ) : null;
  }
  return (
    <Sheet open={open} onOpenChange={setCopilotOpen}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="w-full gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        <SheetTitle className="sr-only">Copilot</SheetTitle>
        <CopilotChat />
      </SheetContent>
    </Sheet>
  );
};
