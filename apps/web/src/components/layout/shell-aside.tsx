"use client";

import { Suspense } from "react";
import { useHotkey } from "@tanstack/react-hotkeys";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";

import type { Layout } from "@repo/contract/layout/layout-schema";
import { SHORTCUTS } from "@/lib/shortcuts";
import { ContributionBoundary, UnknownContribution } from "@/plugins/contribution-boundary";
import { appRegistry } from "@/plugins/registry";

import type { Aside } from "./aside-provider";
import { useAside } from "./aside-provider";
import { useSurfaceLayout } from "./layout-editor";

export const asideOccupantOf = (layout: Layout) => {
  const slot = layout.slots.find((candidate) => candidate.slot === "shell.aside");
  return slot?.sections.find((section) => section.id === slot.occupant) ?? null;
};

/** Hidden below `md` by CSS, not by `isDesktop`: the server renders as desktop, phones too. */
const DOCK =
  "hidden w-[22rem] shrink-0 flex-col border-l border-sidebar-border md:flex lg:w-[26rem]";

/** Docked, it's marked `data-side-panel`, whose keys edit mode's Escape leaves alone. */
const AsideOccupant = ({
  aside: { isDesktop, open, openMobile, setOpen, setOpenMobile, toggle },
}: {
  aside: Aside;
}) => {
  const layout = useSurfaceLayout({ surface: "shell" });
  const occupant = asideOccupantOf(layout);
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
      <panel.Component context={{ close }} options={occupant.options} />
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
export const ShellAside = () => {
  const aside = useAside();
  if (!aside) {
    return null;
  }
  return (
    <Suspense fallback={aside.open ? <div aria-hidden className={DOCK} /> : null}>
      <AsideOccupant aside={aside} />
    </Suspense>
  );
};
