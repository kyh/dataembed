"use client";

import type { Layout } from "@repo/contract/layout/layout-schema";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { useHotkey } from "@tanstack/react-hotkeys";
import { Suspense } from "react";

import { useLayout } from "#/components/layout/layout-editor.tsx";
import { SHORTCUTS } from "#/lib/shortcuts.ts";
import { ContributionBoundary, UnknownContribution } from "#/plugin-host/contribution-boundary.tsx";
import { appRegistry } from "#/plugin-host/registry.ts";

import type { BesideState } from "./beside-provider.tsx";
import { useBeside } from "./beside-provider.tsx";

export const besideOccupantOf = (layout: Layout) => {
  const place = layout.places.find((candidate) => candidate.place === "beside");

  return place?.sections.find((section) => section.id === place.occupant) ?? null;
};

const DOCK =
  "hidden w-[22rem] shrink-0 flex-col overflow-hidden rounded-xl border bg-background shadow-xs md:mr-2 md:mb-2 md:flex lg:w-[26rem] md:in-data-[frame=sidebar]:mt-2";

const BesideOccupant = ({
  beside: { asked, isDesktop, open, openMobile, setOpen, setOpenMobile, toggle },
}: {
  beside: BesideState;
}) => {
  const layout = useLayout({ surface: "shell" });
  const occupant = besideOccupantOf(layout);
  useHotkey(SHORTCUTS.beside, toggle, { enabled: occupant !== null });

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
      <aside aria-label={occupant.title} data-beside="" className={DOCK}>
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
export const Beside = () => {
  const beside = useBeside();

  if (!beside) {
    return null;
  }

  return (
    <Suspense fallback={beside.open ? <div aria-hidden className={DOCK} /> : null}>
      <BesideOccupant beside={beside} />
    </Suspense>
  );
};
