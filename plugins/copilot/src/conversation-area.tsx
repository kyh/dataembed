"use client";

import { shownIn } from "@repo/plugin-sdk/contributions/bar-state";
import type { BarOpen, BarState } from "@repo/plugin-sdk/contributions/bar-state";
import { ChatBarPanel } from "@repo/ui/components/chat-bar";
import { cn } from "cn";
import type { ReactNode } from "react";

const TALLEST = {
  full: "max-h-[min(60dvh,34rem,calc(100dvh-17rem))]",
  peek: "max-h-[min(55dvh,27rem,calc(100dvh-17rem))]",
} as const satisfies Record<BarOpen, string>;

/** What unfolds over the chat bar's row: the conversation, or the list of threads in its place. */
export const ConversationArea = ({
  bar,
  children,
  className,
  list = null,
}: {
  bar: BarState;
  children: ReactNode;
  className?: string;
  list?: ReactNode;
}) => (
  <ChatBarPanel className={TALLEST[shownIn(bar)]}>
    {list === null ? null : <div className="min-h-0 overflow-y-auto">{list}</div>}
    <div className={cn("flex min-h-0 flex-col", className, list !== null && "hidden")}>
      {children}
    </div>
  </ChatBarPanel>
);
