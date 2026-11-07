"use client";

import { Suspense, useEffect } from "react";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";

import type { Layout } from "@repo/contract/layout/layout-schema";
import { ContributionBoundary, UnknownContribution } from "@/plugins/contribution-boundary";
import { appRegistry } from "@/plugins/registry";

import { useSurfaceLayout } from "./layout-editor";
import { setAsideOpen, toggleAside, useAsideOpen, useIsDesktop } from "./shell-aside-store";

/** What the side panel shows: `shell.aside`'s occupant (its first shown section), or nothing. */
export const asideOccupantOf = (layout: Layout) => {
  const slot = layout.slots.find((candidate) => candidate.slot === "shell.aside");
  return slot?.sections.find((section) => section.id === slot.occupant) ?? null;
};

/** ⌘J / Ctrl+J opens and closes the side panel from anywhere in the app, while it has an occupant. */
const useAsideShortcut = (enabled: boolean) => {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "j" && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        toggleAside();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
};

const close = () => setAsideOpen(false);

/**
 * The shell layout's `shell.aside` occupant, docked or in a sheet; nothing without one. Docked,
 * it is marked `data-side-panel`, whose keys edit mode's Escape leaves alone (`useEscapeToLeave`).
 */
const AsideOccupant = () => {
  const layout = useSurfaceLayout({ surface: "shell" });
  const open = useAsideOpen();
  const isDesktop = useIsDesktop();
  const occupant = asideOccupantOf(layout);
  useAsideShortcut(occupant !== null);
  if (!occupant) {
    return null;
  }
  const panel = appRegistry.panel(occupant.id);
  const content = panel ? (
    <ContributionBoundary id={occupant.id} title={occupant.title}>
      <panel.Component context={{ close }} options={occupant.options} />
    </ContributionBoundary>
  ) : (
    <UnknownContribution title={occupant.title} />
  );
  if (isDesktop) {
    return open ? (
      <aside
        aria-label={occupant.title}
        data-side-panel=""
        className="flex w-[22rem] shrink-0 flex-col border-l border-sidebar-border lg:w-[26rem]"
      >
        {content}
      </aside>
    ) : null;
  }
  return (
    <Sheet open={open} onOpenChange={setAsideOpen}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="w-full gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        <SheetTitle className="sr-only">{occupant.title}</SheetTitle>
        {content}
      </SheetContent>
    </Sheet>
  );
};

/**
 * The side panel, docked on the right of every app page from `md` up (a full-height sheet below
 * it): the shell layout's `shell.aside` occupant, inside its boundary, given a way to close
 * itself. Opened and closed by the page header's `AsideToggle` or ⌘J; with no occupant (hidden,
 * or its plugin off) it renders nothing and ⌘J does nothing. The shell layout is prefetched with
 * the workspace's layout; reading it suspends within the panel's own boundary, so a layout the
 * server couldn't prefetch leaves only the panel to the client, not the frame around the page.
 * Its fallback is nothing: the server and the first client render show the panel closed anyway.
 */
export const ShellAside = () => (
  <Suspense fallback={null}>
    <AsideOccupant />
  </Suspense>
);
