"use client";

import { useEffect, useReducer, useRef, useState } from "react";

import {
  THREAD_EVENTS_READY,
  threadEventSchema,
  threadEventsPath,
} from "@repo/contract/agent/thread-event-schema";
import { useHost } from "@repo/plugin-sdk/app";

import { followFinishedCalls } from "./copilot-writes";
import { EMPTY_THREAD, threadReducer } from "./thread-state";

/** Where the stream stands: its history loading, live, or refused (it won't reconnect itself). */
export type ThreadConnection = "failed" | "live" | "loading";

const parsedEvent = (data: string) => {
  try {
    return threadEventSchema.safeParse(JSON.parse(data)).data ?? null;
  } catch {
    // Not an event of ours: nothing to show.
    return null;
  }
};

/**
 * A thread's events from the relay (`threadEventsPath`), folded into what the panel shows. The
 * browser reconnects by itself where it left off; a refusal (the thread ended, the person left the
 * workspace) stops it, and `retry` opens it afresh. Writes the agent finishes reach the page
 * beside it (`copilot-writes.ts`).
 */
export const useThreadEvents = (threadId: string) => {
  const { applyAgentCalls, slug } = useHost();
  const [state, dispatch] = useReducer(threadReducer, EMPTY_THREAD);
  const [connection, setConnection] = useState<ThreadConnection>("loading");
  const reopen = useRef<(() => void) | null>(null);

  useEffect(() => {
    let source: EventSource | null = null;
    const open = () => {
      source?.close();
      const finished = followFinishedCalls(threadId);
      const opened = new EventSource(threadEventsPath(slug, threadId));
      source = opened;
      opened.addEventListener("message", (message) => {
        const event = parsedEvent(message.data);
        if (event === null) {
          return;
        }
        dispatch(event);
        const path = finished.next(event);
        if (path !== null) {
          void applyAgentCalls([path]);
        }
      });
      opened.addEventListener(THREAD_EVENTS_READY, () => {
        finished.caughtUp();
        setConnection("live");
      });
      opened.addEventListener("error", () => {
        if (opened.readyState === EventSource.CLOSED) {
          setConnection("failed");
        } else {
          dispatch({ kind: "reconnecting" });
        }
      });
    };
    open();
    reopen.current = open;
    return () => {
      reopen.current = null;
      source?.close();
    };
  }, [applyAgentCalls, slug, threadId]);

  const retry = () => {
    setConnection("loading");
    reopen.current?.();
  };

  return { connection, retry, state };
};
