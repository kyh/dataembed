"use client";

import { useEffect, useReducer, useRef } from "react";
import { useMutation } from "@tanstack/react-query";

import {
  THREAD_EVENTS_READY,
  threadEventSchema,
  threadEventsPath,
} from "@repo/contract/agent/thread-event-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { useHost } from "@repo/plugin-sdk/app";

import { followFinishedCalls } from "./copilot-writes";
import { sendLifecycle, threadReducer, threadStartedWith } from "./thread-state";
import type { Outgoing, SentMessage } from "./thread-state";

const parsedEvent = (data: string) => {
  try {
    return threadEventSchema.safeParse(JSON.parse(data)).data ?? null;
  } catch {
    return null;
  }
};

// The browser reconnects by itself where it left off. A refusal (the thread ended, the person left
// the workspace) stops it, and `retry` opens it afresh. `first` is the message a thread just
// started with, shown until its history brings it.
export const useThread = (threadId: string, first: SentMessage | null) => {
  const { applyAgentCalls, orpc, slug } = useHost();
  const [state, dispatch] = useReducer(threadReducer, first, threadStartedWith);
  const reopen = useRef<(() => void) | null>(null);
  // A failed send shows on its own bubble, with a retry.
  const sending = useMutation(
    orpc.agent.sendMessage.mutationOptions<string>({
      ...sendLifecycle(dispatch),
      meta: { errorToast: false },
    }),
  );
  const interrupt = useMutation(orpc.agent.interrupt.mutationOptions());

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the thread's EventSource (the relay's SSE): open while this thread shows, closed when it goes or another takes its place
  useEffect(() => {
    let source: EventSource | null = null;
    const open = () => {
      source?.close();
      dispatch({ kind: "reopen" });
      const finished = followFinishedCalls(threadId);
      const opened = new EventSource(threadEventsPath(slug, threadId));
      source = opened;
      opened.addEventListener("message", (message) => {
        const event = parsedEvent(message.data);
        if (event === null) {
          return;
        }
        dispatch(event);
        const call = finished.next(event);
        if (call !== null) {
          void applyAgentCalls([call]);
        }
      });
      opened.addEventListener(THREAD_EVENTS_READY, () => {
        finished.caughtUp();
        dispatch({ kind: "caughtUp" });
      });
      opened.addEventListener("error", () => {
        dispatch({ kind: "streamError", retrying: opened.readyState !== EventSource.CLOSED });
      });
    };
    open();
    reopen.current = open;
    return () => {
      reopen.current = null;
      source?.close();
    };
  }, [applyAgentCalls, slug, threadId]);

  const deliver = (text: string, context: JsonObject) =>
    sending.mutate({ context, message: text, thread: threadId, workspace: slug });

  return {
    /** A failed message again, with the page it was written on. */
    resend: (failed: Extract<Outgoing, { kind: "failed" }>) => {
      dispatch({ key: failed.key, kind: "discard" });
      deliver(failed.text, failed.context);
    },
    retry: () => reopen.current?.(),
    /** A message written anew. */
    send: (text: string, context: JsonObject) => {
      dispatch({ kind: "giveUpFailed" });
      deliver(text, context);
    },
    sending: sending.isPending,
    state,
    stop: () => interrupt.mutate({ thread: threadId, workspace: slug }),
  };
};
