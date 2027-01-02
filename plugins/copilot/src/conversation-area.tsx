"use client";

import type { BarSize } from "@repo/plugin-sdk/contributions/panels";
import { cn } from "cn";
import type { ReactNode } from "react";

const HEIGHTS = {
  folded: "h-0",
  full: "h-[min(60dvh,34rem,calc(100dvh-17rem))]",
  peek: "h-40",
} as const satisfies Record<BarSize, string>;

const EMPTY_HEIGHTS = { ...HEIGHTS, full: "h-28" } as const satisfies Record<BarSize, string>;

/** What unfolds over the chat bar's row. Folded it stays mounted, out of reach, to open where it was. */
export const ConversationArea = ({
  children,
  className,
  empty = false,
  list = null,
  size,
}: {
  children: ReactNode;
  className?: string;
  /** Nothing said yet: open, it takes only the room its words need. */
  empty?: boolean;
  /** The list of threads, shown in the conversation's place. */
  list?: ReactNode;
  size: BarSize;
}) => (
  <div
    inert={size === "folded"}
    className={cn(
      "flex min-h-0 flex-col overflow-hidden transition-[height] duration-250 ease-standard",
      (empty && list === null ? EMPTY_HEIGHTS : HEIGHTS)[size],
    )}
  >
    {list === null ? null : <div className="min-h-0 flex-1 overflow-y-auto">{list}</div>}
    <div className={cn("flex min-h-0 flex-1 flex-col", className, list !== null && "hidden")}>
      {children}
    </div>
  </div>
);
