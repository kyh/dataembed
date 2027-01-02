"use client";

import { createContext, use } from "react";
import type { ReactNode } from "react";

const SplitPartContext = createContext<"aside" | "main" | null>(null);

/** Which part of a `split` a node draws in, or null outside one: an aside draws numbers and filters bare. */
export const useSplitPart = () => use(SplitPartContext);

const PICTURE_HEIGHT = 420;

/** How tall a chart draws: as the page's picture in a split's main part, else its own height. */
export const useChartHeight = () => (useSplitPart() === "main" ? PICTURE_HEIGHT : undefined);

/** The `split` node: what matters and what narrows it, in a column that stays, beside one picture and its rows. */
export const SpecSplit = ({ aside, children }: { aside: ReactNode; children: ReactNode }) => (
  <div className="@container min-w-0">
    <div className="flex flex-col gap-8 @2xl:flex-row @2xl:gap-12">
      <SplitPartContext value="aside">
        <aside className="flex shrink-0 flex-col gap-7 @max-2xl:contents @2xl:sticky @2xl:top-8 @2xl:w-60 @2xl:self-start">
          {aside}
        </aside>
      </SplitPartContext>
      <SplitPartContext value="main">
        <div className="flex min-w-0 flex-1 flex-col gap-12">{children}</div>
      </SplitPartContext>
    </div>
  </div>
);
