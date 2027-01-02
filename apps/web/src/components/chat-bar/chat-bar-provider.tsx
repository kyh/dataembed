"use client";

import { barReducer, FOLDED_BAR } from "@repo/plugin-sdk/contributions/bar-state";
import type { BarEvent, BarState } from "@repo/plugin-sdk/contributions/bar-state";
import { createContext, use, useCallback, useMemo, useReducer, useState } from "react";
import type { ReactNode } from "react";

/**
 * `ask` opens the bar on a new thread with the message in its box, and is stable across renders.
 * `asked` is the last one; `asks` counts them, to mount the bar's panel afresh.
 */
export interface ChatBarHandle {
  ask: (message: string) => void;
  asked: { asks: number; message: string | null };
  send: (event: BarEvent) => void;
  state: BarState;
}

const ChatBarContext = createContext<ChatBarHandle | null>(null);

/** Null outside a workspace's shell, the only place with a chat bar. */
export const useChatBar = () => use(ChatBarContext);

/** Every load starts folded: open, the conversation covers the page. */
export const ChatBarProvider = ({ children }: { children: ReactNode }) => {
  const [state, send] = useReducer(barReducer, FOLDED_BAR);
  const [asked, setAsked] = useState<ChatBarHandle["asked"]>({ asks: 0, message: null });

  const ask = useCallback((message: string) => {
    setAsked((before) => ({ asks: before.asks + 1, message }));
    send("asked");
  }, []);

  const bar = useMemo(
    () => ({ ask, asked, send, state }) satisfies ChatBarHandle,
    [ask, asked, state],
  );

  return <ChatBarContext value={bar}>{children}</ChatBarContext>;
};
