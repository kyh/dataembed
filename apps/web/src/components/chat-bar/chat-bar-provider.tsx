"use client";

import type { BarSize } from "@repo/plugin-sdk/contributions/panels";
import { createContext, use, useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";

/**
 * `ask` opens the bar on a new thread with the message in its box, and is stable across renders.
 * `asked` is the last one; `asks` counts them, to mount the bar's panel afresh.
 */
export interface ChatBarState {
  ask: (message: string) => void;
  asked: { asks: number; message: string | null };
  setSize: (size: BarSize) => void;
  size: BarSize;
}

const ChatBarContext = createContext<ChatBarState | null>(null);

/** Null outside a workspace's shell, the only place with a chat bar. */
export const useChatBar = () => use(ChatBarContext);

/** Every load starts folded: open, the conversation covers the page. */
export const ChatBarProvider = ({ children }: { children: ReactNode }) => {
  const [size, setSize] = useState<BarSize>("folded");
  const [asked, setAsked] = useState<ChatBarState["asked"]>({ asks: 0, message: null });

  const ask = useCallback((message: string) => {
    setAsked((before) => ({ asks: before.asks + 1, message }));
    setSize("full");
  }, []);

  const bar = useMemo(
    () => ({ ask, asked, setSize, size }) satisfies ChatBarState,
    [ask, asked, size],
  );

  return <ChatBarContext value={bar}>{children}</ChatBarContext>;
};
