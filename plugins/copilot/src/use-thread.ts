"use client";

import { consumeAsyncIterator } from "@orpc/client";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { useHost } from "@repo/plugin-sdk/app";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useReducer, useRef } from "react";

import { followFinishedCalls } from "./copilot-writes.ts";
import { sendLifecycle, threadReducer, threadStartedWith } from "./thread-state.ts";
import type { Outgoing, SentMessage } from "./thread-state.ts";

export const useThread = (threadId: string, first: SentMessage | null) => {
  const { applyAgentCalls, orpc, slug } = useHost();
  const [state, dispatch] = useReducer(threadReducer, first, threadStartedWith);
  const reopen = useRef<(() => void) | null>(null);

  const sending = useMutation(
    orpc.threads.sendMessage.mutationOptions<string>({
      ...sendLifecycle(dispatch),
      meta: { errorToast: false },
    }),
  );

  const interrupt = useMutation(
    orpc.threads.interrupt.mutationOptions({
      onError: () => {
        dispatch({ kind: "stopFailed" });
      },
      onMutate: () => {
        dispatch({ kind: "stopRequested" });
      },
    }),
  );

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the thread's event stream (`threads.events`): open while this thread shows, aborted when it goes or another takes its place
  useEffect(() => {
    let connection = new AbortController();

    const open = () => {
      connection.abort();
      const current = new AbortController();
      connection = current;

      const live =
        <A extends unknown[]>(handle: (...args: A) => void) =>
        (...args: A) => {
          if (!current.signal.aborted) {
            handle(...args);
          }
        };

      const lost = live(() => {
        dispatch({ kind: "streamError", retrying: false });
      });

      dispatch({ kind: "reopen" });
      const finished = followFinishedCalls(threadId);

      const events = orpc.threads.events.call(
        { threadId, workspace: slug },
        {
          context: {
            onRetry: live(() => {
              dispatch({ kind: "streamError", retrying: true });
            }),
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

  const deliver = (text: string, context: JsonObject) => {
    sending.mutate({ context, message: text, threadId, workspace: slug });
  };

  return {
    resend: (failed: Extract<Outgoing, { kind: "failed" }>) => {
      dispatch({ key: failed.key, kind: "discard" });
      deliver(failed.text, failed.context);
    },
    retry: () => reopen.current?.(),
    send: (text: string, context: JsonObject) => {
      dispatch({ kind: "giveUpFailed" });
      deliver(text, context);
    },
    sending: sending.isPending,
    state,
    stop: () => {
      interrupt.mutate({ threadId, workspace: slug });
    },
  };
};
