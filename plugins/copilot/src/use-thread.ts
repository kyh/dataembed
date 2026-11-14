"use client";

import { useEffect, useReducer, useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { consumeAsyncIterator } from "@orpc/client";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import { useHost } from "@repo/plugin-sdk/app";

import { followFinishedCalls } from "./copilot-writes";
import { EMPTY_THREAD, threadReducer } from "./thread-state";

// The stream reconnects by itself where it left off. A refusal (the thread was deleted, the person
// left the workspace) or the thread's end stops it, and `retry` opens it afresh.
export const useThread = (threadId: string) => {
  const { applyAgentCalls, orpc, slug } = useHost();
  const [state, dispatch] = useReducer(threadReducer, EMPTY_THREAD);
  const reopen = useRef<(() => void) | null>(null);
  // A failed send shows on its own bubble, with a retry.
  const sending = useMutation(
    orpc.agent.sendMessage.mutationOptions({ meta: { errorToast: false } }),
  );
  const interrupt = useMutation(orpc.agent.interrupt.mutationOptions());

  useEffect(() => {
    let connection = new AbortController();
    const open = () => {
      connection.abort();
      const current = new AbortController();
      connection = current;
      // A stream closed for the next one says nothing more, its abort included.
      const live =
        <A extends unknown[]>(handle: (...args: A) => void) =>
        (...args: A) => {
          if (!current.signal.aborted) {
            handle(...args);
          }
        };
      const lost = live(() => dispatch({ kind: "streamError", retrying: false }));
      dispatch({ kind: "reopen" });
      const finished = followFinishedCalls(threadId);
      const events = orpc.agent.threadEvents.call(
        { thread: threadId, workspace: slug },
        {
          context: {
            onRetry: live(() => dispatch({ kind: "streamError", retrying: true })),
            retry: Number.POSITIVE_INFINITY,
          },
          signal: current.signal,
        },
      );
      consumeAsyncIterator(events, {
        onError: lost,
        onEvent: live((event) => {
          dispatch(event);
          if (event.kind === "caughtUp") {
            finished.caughtUp();
            return;
          }
          const call = finished.next(event);
          if (call !== null) {
            void applyAgentCalls([call]);
          }
        }),
        onSuccess: lost,
      });
    };
    open();
    reopen.current = open;
    return () => {
      reopen.current = null;
      connection.abort();
    };
  }, [applyAgentCalls, orpc, slug, threadId]);

  const post = (variables: NonNullable<typeof sending.variables>) => {
    dispatch({ kind: "send", text: variables.message });
    sending.mutate(variables, {
      onError: (error) => dispatch({ kind: "sendFailed", message: error.message }),
    });
  };

  return {
    /** The failed send again, with the page it was written on. */
    resend: () => {
      if (sending.variables) {
        post(sending.variables);
      }
    },
    retry: () => reopen.current?.(),
    send: (text: string, context: JsonObject) =>
      post({ context, message: text, thread: threadId, workspace: slug }),
    sending: sending.isPending,
    state,
    stop: () => interrupt.mutate({ thread: threadId, workspace: slug }),
  };
};
