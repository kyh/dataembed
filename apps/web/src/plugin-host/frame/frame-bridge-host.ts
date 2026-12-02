import { ORPCError } from "@orpc/client";
import { accessAt } from "@repo/contract";
import type {
  FrameMessage,
  FrameNavigateTarget,
  FrameToastTone,
  HostMessage,
} from "@repo/contract/plugin/frame-bridge";
import {
  frameCallAllowed,
  frameConnectSchema,
  frameMessageSchema,
} from "@repo/contract/plugin/frame-bridge";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import { MutationObserver, noop, QueryObserver } from "@tanstack/react-query";
import type { QueryCacheNotifyEvent, QueryClient } from "@tanstack/react-query";
import { z } from "zod";

import type { ProcedureUtilsAt } from "#/orpc/client.ts";

const MAX_CALLS_IN_FLIGHT = 8;

const MAX_ERROR_MESSAGE = 2000;

export interface FrameBridgeOptions {
  calls: readonly string[];
  /** False too when the question goes away (`signal` aborts as the page hides). */
  confirm: (call: string, input: JsonObject, signal: AbortSignal) => Promise<boolean>;
  /** The record the frame sits on and the theme, now: a document is told them as it connects. */
  context: () => FrameContextMessage;
  /** The iframe's window now, whose first connect is the frame's end of the bridge. */
  frame: () => MessageEventSource | null;
  navigate: (to: FrameNavigateTarget) => void;
  /** The app's `procedureUtilsAt`: a call's query and mutation options. */
  procedures: ProcedureUtilsAt;
  queryClient: QueryClient;
  resize: (height: number) => void;
  toast: (message: string, tone: FrameToastTone) => void;
  /**
   * Only then may the frame write or navigate, so a frame acting on its own as it opens, as each
   * viewer, does nothing.
   */
  viewerActing: () => boolean;
  /** Every call's, whatever the frame's input names. */
  workspace: string;
}

type CallMessage = Extract<FrameMessage, { type: "call" }>;

const refused = (id: number, code: string, message: string) =>
  ({
    error: { code, message },
    id,
    ok: false,
    type: "result",
  }) satisfies HostMessage;

type Consent = "busy" | "no" | "unshown" | "yes";

const CONSENT_REFUSALS = {
  busy: {
    code: "TOO_MANY_REQUESTS",
    message: "The viewer is being asked about another write: wait for it",
  },
  no: { code: "FORBIDDEN", message: "The viewer declined" },
  unshown: { code: "FORBIDDEN", message: "The page went out of view before the viewer answered" },
} as const satisfies Record<Exclude<Consent, "yes">, { code: string; message: string }>;

type CachedQuery = QueryCacheNotifyEvent["query"];

/** A frame reading more distinct inputs than this stops hearing of changes to its oldest. */
export const MAX_READS_OBSERVED = 50;

const frameReads = (queryClient: QueryClient, procedures: ProcedureUtilsAt) => {
  const observed = new Map<CachedQuery, () => void>();

  return {
    dropped: (query: CachedQuery) => observed.delete(query),
    fetch: async (path: ProcedurePath, input: JsonObject) => {
      const options = procedures(path).queryOptions({ input });
      const observer = new QueryObserver(queryClient, { ...options, enabled: false });
      const query = observer.getCurrentQuery();
      const stop = observed.get(query) ?? observer.subscribe(noop);
      observed.delete(query);
      observed.set(query, stop);

      for (const [oldest, stopOldest] of observed) {
        if (observed.size <= MAX_READS_OBSERVED) {
          break;
        }

        stopOldest();
        observed.delete(oldest);
      }

      try {
        return await queryClient.query({ ...options, staleTime: 0 });
      } catch (error) {
        query.setState({ isInvalidated: false });
        throw error;
      }
    },
    has: (query: CachedQuery) => observed.has(query),
    release: () => {
      for (const stop of observed.values()) {
        stop();
      }

      observed.clear();
    },
  };
};

type FrameReads = ReturnType<typeof frameReads>;

const write = async (
  { procedures, queryClient }: Pick<FrameBridgeOptions, "procedures" | "queryClient">,
  path: ProcedurePath,
  input: JsonObject,
) => {
  const observer = new MutationObserver(queryClient, procedures(path).mutationOptions());

  try {
    return await observer.mutate(input);
  } finally {
    observer.reset();
  }
};

const orpcRefusalSchema = z.object({ code: z.string(), message: z.string() });

const answerOf = async (
  { id, input, path: name }: CallMessage,
  { calls, procedures, queryClient, viewerActing, workspace }: FrameBridgeOptions,
  reads: FrameReads,
  askFirst: (call: string, input: JsonObject) => Promise<Consent>,
) => {
  const verdict = frameCallAllowed(name, calls, accessAt);

  if (!verdict.allowed) {
    return refused(id, "FORBIDDEN", verdict.reason);
  }

  const fields = jsonObjectSchema.safeParse(input ?? {});

  if (!fields.success) {
    return refused(id, "BAD_REQUEST", "A call's input is an object");
  }

  if (verdict.kind === "write" && !viewerActing()) {
    return refused(id, "FORBIDDEN", "A panel writes only while the viewer is using it");
  }

  const consent = verdict.destructive ? await askFirst(name, fields.data) : "yes";

  if (consent !== "yes") {
    const { code, message } = CONSENT_REFUSALS[consent];

    return refused(id, code, message);
  }

  const variables: JsonObject = { ...fields.data, workspace };

  try {
    const data =
      verdict.kind === "read"
        ? await reads.fetch(verdict.path, variables)
        : await write({ procedures, queryClient }, verdict.path, variables);

    return { data, id, ok: true, type: "result" } satisfies HostMessage;
  } catch (error) {
    const answered =
      error instanceof ORPCError ? orpcRefusalSchema.safeParse(error).data : undefined;

    return answered === undefined
      ? refused(id, "INTERNAL_SERVER_ERROR", "The call failed")
      : refused(id, answered.code, answered.message.slice(0, MAX_ERROR_MESSAGE));
  }
};

const frameServing = (options: FrameBridgeOptions, post: (message: HostMessage) => void) => {
  const unshown = new AbortController();
  const reads = frameReads(options.queryClient, options.procedures);
  let invalidating = false;
  let asking = false;

  const askFirst = async (name: string, input: JsonObject) => {
    if (asking) {
      return "busy" satisfies Consent;
    }

    asking = true;

    try {
      const agreed = await options.confirm(name, input, unshown.signal);

      if (unshown.signal.aborted) {
        return "unshown" satisfies Consent;
      }

      return (agreed ? "yes" : "no") satisfies Consent;
    } finally {
      asking = false;
    }
  };

  const unsubscribe = options.queryClient.getQueryCache().subscribe((event) => {
    const changed =
      event.type === "removed"
        ? reads.dropped(event.query)
        : event.type === "updated" && event.action.type === "invalidate" && reads.has(event.query);

    if (!changed || invalidating) {
      return;
    }

    invalidating = true;
    queueMicrotask(() => {
      invalidating = false;
      post({ type: "invalidate" });
    });
  });

  return {
    act: (message: Exclude<FrameMessage, CallMessage>) => {
      switch (message.type) {
        case "resize": {
          options.resize(message.height);

          return;
        }

        case "navigate": {
          if (options.viewerActing()) {
            options.navigate(message.to);
          }

          return;
        }

        case "toast": {
          options.toast(message.message, message.tone);

          return;
        }

        default: {
          message satisfies never;
        }
      }
    },
    answer: async (message: CallMessage) => await answerOf(message, options, reads, askFirst),
    hide: () => {
      unshown.abort();
      unsubscribe();
      reads.release();
    },
    options,
  };
};

type FrameServing = ReturnType<typeof frameServing>;

export type FrameContextMessage = Extract<HostMessage, { type: "context" }>;

const firstConnects = new WeakMap<MessageEventSource, { nonce: string; port: MessagePort }>();
const connectsHeard = new Set<() => void>();

/**
 * Reads each frame window's connect off `page` (the app's window): the first a window posts is its
 * document's end of the bridge, before any author code could post one.
 */
export const hearFrameConnects = (page: EventTarget) => {
  page.addEventListener("message", (event) => {
    if (!(event instanceof MessageEvent)) {
      return;
    }

    const [port] = event.ports;
    const connect = frameConnectSchema.safeParse(event.data);

    if (
      event.source === null ||
      port === undefined ||
      !connect.success ||
      firstConnects.has(event.source)
    ) {
      return;
    }

    firstConnects.set(event.source, { nonce: connect.data.nonce, port });

    for (const heard of connectsHeard) {
      heard();
    }
  });
};

if (typeof window !== "undefined") {
  hearFrameConnects(window);
}

interface FrameConnection {
  nonce: string;
  loaded: (frame: MessageEventSource | null) => "first" | "navigated";
  post: (message: HostMessage) => void;
  serve: (options: FrameBridgeOptions) => () => void;
}

/**
 * The bridge to an iframe's document, over the port that document made. Messages on the window
 * are read only for a frame's connect: the port is the only way in. A message that doesn't parse
 * is dropped: the frame's own bootstrap never sends one.
 */
export const frameConnection = () => {
  const nonce = crypto.randomUUID();

  let link: { status: "waiting" } | { port: MessagePort; status: "open" } | { status: "closed" } = {
    status: "waiting",
  };

  const loadedFrames = new WeakSet<MessageEventSource>();
  let serving: FrameServing | null = null;
  const waiting: CallMessage[] = [];
  let unshownHeight: number | null = null;
  let inFlight = 0;

  const post = (message: HostMessage) => {
    if (link.status !== "open") {
      return;
    }

    const { port } = link;
    port.postMessage(message);
  };

  const call = async (message: CallMessage, current: FrameServing, port: MessagePort) => {
    const reply = (answer: HostMessage) => {
      if (link.status === "open" && link.port === port) {
        port.postMessage(answer);
      }
    };

    if (inFlight >= MAX_CALLS_IN_FLIGHT) {
      reply(refused(message.id, "TOO_MANY_REQUESTS", "Too many calls at once: wait for some"));

      return;
    }

    inFlight += 1;

    try {
      reply(await current.answer(message));
    } finally {
      inFlight -= 1;
    }
  };

  const receive = (event: MessageEvent) => {
    const parsed = frameMessageSchema.safeParse(event.data);

    if (!parsed.success || link.status !== "open") {
      return;
    }

    const message = parsed.data;

    if (serving === null) {
      if (message.type === "call") {
        if (waiting.length < MAX_CALLS_IN_FLIGHT) {
          waiting.push(message);
        } else {
          post(refused(message.id, "TOO_MANY_REQUESTS", "Too many calls at once: wait for some"));
        }
      } else if (message.type === "resize") {
        unshownHeight = message.height;
      }

      return;
    }

    if (message.type === "call") {
      void call(message, serving, link.port);

      return;
    }

    serving.act(message);
  };

  const detach = () => {
    waiting.length = 0;

    if (link.status === "open") {
      link.port.removeEventListener("message", receive);
      link.port.close();
    }
  };

  const attach = (current: FrameServing) => {
    const frame = current.options.frame();

    if (link.status === "closed" || frame === null) {
      return;
    }

    const connect = firstConnects.get(frame);

    if (connect?.nonce !== nonce || (link.status === "open" && link.port === connect.port)) {
      return;
    }

    const { port } = connect;
    detach();
    port.addEventListener("message", receive);
    port.start();
    link = { port, status: "open" };
    post(current.options.context());
  };

  const stopServing = () => {
    serving?.hide();
    serving = null;
  };

  return {
    loaded: (frame) => {
      if (frame !== null && link.status !== "closed" && !loadedFrames.has(frame)) {
        loadedFrames.add(frame);

        return "first";
      }

      stopServing();
      detach();
      link = { status: "closed" };

      return "navigated";
    },
    nonce,
    post,
    serve: (options) => {
      if (link.status === "closed") {
        return noop;
      }

      const current = frameServing(options, post);
      serving = current;
      const held = link.status === "open" ? link.port : null;

      const claim = () => {
        attach(current);
      };

      claim();
      connectsHeard.add(claim);

      if (unshownHeight !== null) {
        options.resize(unshownHeight);
        unshownHeight = null;
      }

      if (link.status === "open" && link.port === held) {
        post({ type: "invalidate" });

        for (const message of waiting.splice(0)) {
          void call(message, current, link.port);
        }
      }

      return () => {
        connectsHeard.delete(claim);

        if (serving === current) {
          stopServing();
        }
      };
    },
  } satisfies FrameConnection;
};
