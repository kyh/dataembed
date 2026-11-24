"use client";

import type { Layout } from "@repo/contract/layout/layout-schema";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { useHotkey } from "@tanstack/react-hotkeys";
import { Suspense } from "react";

import { useLayout } from "@/components/layout/layout-editor";
import { SHORTCUTS } from "@/lib/shortcuts";
import { ContributionBoundary, UnknownContribution } from "@/plugin-host/contribution-boundary";
import { appRegistry } from "@/plugin-host/registry";

import type { SidePanelState } from "./side-panel-provider";
import { useSidePanel } from "./side-panel-provider";

export const sidePanelOccupantOf = (layout: Layout) => {
  const slot = layout.slots.find((candidate) => candidate.slot === "shell.sidePanel");

  return slot?.sections.find((section) => section.id === slot.occupant) ?? null;
};

const DOCK =
  "hidden w-[22rem] shrink-0 flex-col overflow-hidden rounded-[10px] border bg-background md:mr-1.5 md:mb-1.5 md:flex lg:w-[26rem]";

const SidePanelOccupant = ({
  sidePanel: { asked, isDesktop, open, openMobile, setOpen, setOpenMobile, toggle },
}: {
  sidePanel: SidePanelState;
}) => {
  const layout = useLayout({ surface: "shell" });
  const occupant = sidePanelOccupantOf(layout);
  useHotkey(SHORTCUTS.sidePanel, toggle, { enabled: occupant !== null });

  if (!occupant) {
    return null;
  }

  const close = () => {
    if (isDesktop) {
      setOpen(false);
    } else {
      setOpenMobile(false);
    }
  };

  const panel = appRegistry.panel(occupant.id);

  const content = panel ? (
    <ContributionBoundary id={occupant.id} title={occupant.title}>
      <panel.Component
        key={asked.asks}
        context={{ asked: asked.message, close }}
        options={occupant.options}
      />
    </ContributionBoundary>
  ) : (
    <UnknownContribution title={occupant.title} />
  );

  if (isDesktop) {
    return open ? (
      <aside aria-label={occupant.title} data-side-panel="" className={DOCK}>
        {content}
      </aside>
    ) : null;
  }

  return (
    <Sheet open={openMobile} onOpenChange={setOpenMobile}>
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
 * Suspends within its own boundary, so a layout the server couldn't prefetch leaves only the panel
 * to the client. Meanwhile a docked panel keeps its width, so the page doesn't reflow when it lands.
 */
export const SidePanel = () => {
  const sidePanel = useSidePanel();

  if (!sidePanel) {
    return null;
  }

  return (
    <Suspense fallback={sidePanel.open ? <div aria-hidden className={DOCK} /> : null}>
      <SidePanelOccupant sidePanel={sidePanel} />
    </Suspense>
  );
};
