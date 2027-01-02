"use client";

import { consumeAsyncIterator } from "@orpc/client";
import { screenShowHref } from "@repo/contract/agent/screen-show";
import { failureOf } from "@repo/contract/failure";
import type { ThreadStreamEvent } from "@repo/contract/thread/thread-event-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { useHost } from "@repo/plugin-sdk/app";
import { noop, useMutation } from "@tanstack/react-query";
import { useEffect, useReducer } from "react";

import { followFinishedCalls } from "./copilot-writes.ts";
import { sendLifecycle, threadReducer, threadStartedWith } from "./thread-state.ts";
import type { Outgoing, SentMessage } from "./thread-state.ts";

/** `open`: the conversation shows. Folded, the thread is followed only while a message or turn is on its way. */
export const useThread = (threadId: string, first: SentMessage | null, open: boolean) => {
  const { applyAgentCalls, navigate, orpc, slug } = useHost();
  const [state, dispatch] = useReducer(threadReducer, first, threadStartedWith);
  const [attempt, reconnect] = useReducer((count: number) => count + 1, 0);

  const followed =
    open ||
    state.turn.kind === "running" ||
    state.turn.kind === "stopping" ||
    state.outbox.some((outgoing) => outgoing.kind !== "failed");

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

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the thread's event stream (`threads.events`): open while this thread is followed, aborted when it goes, another takes its place or it reconnects
  useEffect(() => {
    if (!followed) {
      return noop;
    }

    const connection = new AbortController();

    const live =
      <A extends unknown[]>(handle: (...args: A) => void) =>
      (...args: A) => {
        if (!connection.signal.aborted) {
          handle(...args);
        }
      };

    dispatch({ kind: "reopen" });
    const finished = followFinishedCalls(threadId);

    const events = orpc.threads.events.call(
      { threadId, workspace: slug },
      {
        context: {
          onRetry: live(() => {
            dispatch({ kind: "streamDropped" });
          }),
          retry: Number.POSITIVE_INFINITY,
        },
        signal: connection.signal,
      },
    );

    consumeAsyncIterator(events, {
      onError: live((cause: unknown) => {
        dispatch({ failure: failureOf(cause), kind: "streamEnded" });
      }),
      onEvent: live((event: ThreadStreamEvent) => {
        dispatch(event);

        if (event.kind === "caughtUp") {
          finished.caughtUp();

          return;
        }

        const done = finished.next(event);

        if (done?.kind === "call") {
          void applyAgentCalls([done.call]);
        }

        if (done?.kind === "screen") {
          navigate(screenShowHref(slug, done.show));
        }
      }),
      onSuccess: live(() => {
        reconnect();
      }),
    });

    return () => {
      connection.abort();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new attempt (Try again, or a stream the server closed) opens the stream again
  }, [applyAgentCalls, attempt, followed, navigate, orpc, slug, threadId]);

  const deliver = (text: string, context: JsonObject) => {
    sending.mutate({ context, message: text, threadId, workspace: slug });
  };

  return {
    resend: (failed: Extract<Outgoing, { kind: "failed" }>) => {
      dispatch({ key: failed.key, kind: "discard" });
      deliver(failed.text, failed.context);
    },
    retry: () => {
      reconnect();
    },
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
