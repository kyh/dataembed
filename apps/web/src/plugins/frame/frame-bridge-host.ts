import { ORPCError } from "@orpc/client";
import { MutationObserver, noop, QueryObserver } from "@tanstack/react-query";
import type { QueryCacheNotifyEvent, QueryClient } from "@tanstack/react-query";

import { accessAt } from "@repo/contract";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type {
  FrameMessage,
  FrameNavigateTarget,
  FrameToastTone,
  HostMessage,
} from "@repo/contract/plugin/frame-bridge";
import {
  FRAME_CONNECT,
  frameCallAllowed,
  frameMessageSchema,
} from "@repo/contract/plugin/frame-bridge";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureUtilsAt } from "@/orpc/client";

/** More of a frame's calls than this at once are refused, not queued. */
const MAX_CALLS_IN_FLIGHT = 8;

const MAX_ERROR_MESSAGE = 2000;

export interface FrameBridgeOptions {
  calls: readonly string[];
  /** False too when the question goes away (`signal` aborts when the bridge closes). */
  confirm: (call: string, input: JsonObject, signal: AbortSignal) => Promise<boolean>;
  navigate: (to: FrameNavigateTarget) => void;
  openRecord: (object: string, recordId: string) => void;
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

export interface FrameBridge {
  close: () => void;
  post: (message: HostMessage) => void;
}

type CallMessage = Extract<FrameMessage, { type: "call" }>;

const refused = (id: number, code: string, message: string): HostMessage => ({
  error: { code, message },
  id,
  ok: false,
  type: "result",
});

/** The viewer's answer to a write that asks first; `busy` while they're asked about another. */
type Consent = "busy" | "no" | "yes";

const CONSENT_REFUSALS = {
  busy: {
    code: "TOO_MANY_REQUESTS",
    message: "The viewer is being asked about another write: wait for it",
  },
  no: { code: "FORBIDDEN", message: "The viewer declined" },
} as const satisfies Record<Exclude<Consent, "yes">, { code: string; message: string }>;

/** A query as the cache holds it, whatever it reads. */
type CachedQuery = QueryCacheNotifyEvent["query"];

/** A frame reading more distinct inputs than this stops hearing of changes to its oldest. */
export const MAX_READS_OBSERVED = 50;

/**
 * The reads a frame made most recently, each observed until its bridge closes or newer ones push it
 * out. The cache collects a query nothing observes after five minutes, and an invalidation reaches
 * only the queries in it: unobserved, a frame idle that long would never hear that what it read
 * changed. Observing fetches nothing; observing every input a frame ever read would keep each one's
 * rows in the tab for the panel's life.
 */
const frameReads = (queryClient: QueryClient) => {
  // Each read's query, with what stops observing it, least recently read first. By the cache's own
  // entry, not its key: a read the app dropped and the frame made again is another.
  const observed = new Map<CachedQuery, () => void>();
  return {
    /** Whether `query` was one of them, until the cache dropped it: its observer goes with it. */
    dropped: (query: CachedQuery) => observed.delete(query),
    fetch: async (path: ProcedurePath, input: JsonObject) => {
      const options = procedureUtilsAt(path).queryOptions({ input });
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
        // The frame reads again when cued: an answer cached since may have been read before the
        // write it was cued for finished, while nothing refetched this inactive query.
        return await queryClient.fetchQuery({ ...options, staleTime: 0 });
      } catch (error) {
        // A failed fetch leaves the query invalidated, and invalidating it again dispatches
        // nothing: the frame would never be cued to try again.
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

/** As the app's mutations run, so the cache applies its invalidations. */
const write = async (queryClient: QueryClient, path: ProcedurePath, input: JsonObject) => {
  const observer = new MutationObserver(queryClient, procedureUtilsAt(path).mutationOptions());
  try {
    return await observer.mutate(input);
  } finally {
    // The cache collects a mutation only once nothing observes it.
    observer.reset();
  }
};

const answerOf = async (
  { id, input, path: name }: CallMessage,
  { calls, queryClient, viewerActing, workspace }: FrameBridgeOptions,
  reads: FrameReads,
  askFirst: (call: string, input: JsonObject) => Promise<Consent>,
): Promise<HostMessage> => {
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
    // Through the query client: reads share the app's cache, writes apply their invalidations.
    const data =
      verdict.kind === "read"
        ? await reads.fetch(verdict.path, variables)
        : await write(queryClient, verdict.path, variables);
    return { data, id, ok: true, type: "result" };
  } catch (error) {
    return error instanceof ORPCError
      ? refused(id, error.code, error.message.slice(0, MAX_ERROR_MESSAGE))
      : refused(id, "INTERNAL_SERVER_ERROR", "The call failed");
  }
};

/** A message that doesn't parse is dropped: the frame's own bootstrap never sends one. */
export const openFrameBridge = (port: MessagePort, options: FrameBridgeOptions): FrameBridge => {
  const closed = new AbortController();
  const reads = frameReads(options.queryClient);
  let inFlight = 0;
  let invalidating = false;
  let asking = false;
  const post = (message: HostMessage) => {
    if (!closed.signal.aborted) {
      port.postMessage(message);
    }
  };
  // One question at a time: a frame can't stack dialogs over the page.
  const askFirst = async (name: string, input: JsonObject): Promise<Consent> => {
    if (asking) {
      return "busy";
    }
    asking = true;
    try {
      const agreed = await options.confirm(name, input, closed.signal);
      return agreed && !closed.signal.aborted ? "yes" : "no";
    } finally {
      asking = false;
    }
  };
  const call = async (message: CallMessage) => {
    if (inFlight >= MAX_CALLS_IN_FLIGHT) {
      post(refused(message.id, "TOO_MANY_REQUESTS", "Too many calls at once: wait for some"));
      return;
    }
    inFlight += 1;
    try {
      post(await answerOf(message, options, reads, askFirst));
    } finally {
      inFlight -= 1;
    }
  };
  const receive = (event: MessageEvent) => {
    const parsed = frameMessageSchema.safeParse(event.data);
    if (!parsed.success) {
      return;
    }
    const message = parsed.data;
    switch (message.type) {
      case "call": {
        call(message);
        return;
      }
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
      case "openRecord": {
        if (options.viewerActing()) {
          options.openRecord(message.object, message.recordId);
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
  };
  // What the frame read was invalidated or dropped: its cue to call again. One invalidation sets
  // off many queries' at once: the frame hears of it once.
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
  port.addEventListener("message", receive);
  port.start();
  return {
    close: () => {
      closed.abort();
      unsubscribe();
      reads.release();
      port.removeEventListener("message", receive);
      port.close();
    },
    post,
  };
};

export interface FrameWindow {
  postMessage: (
    message: { type: typeof FRAME_CONNECT },
    targetOrigin: string,
    transfer: MessagePort[],
  ) => void;
}

export type FrameContextMessage = Extract<HostMessage, { type: "context" }>;

export interface FrameConnection {
  close: () => void;
  loaded: (frame: FrameWindow | null) => void;
  /** Dropped unless connected. */
  post: (message: HostMessage) => void;
}

/**
 * Only the first load (the document the host wrote) gets the port; a later one is the frame having
 * navigated itself to a document the host never vouched for, so the bridge closes for good.
 * Messages on the window are never read: the port is the only way in.
 */
export const frameConnection = (
  options: FrameBridgeOptions,
  contextNow: () => FrameContextMessage,
  navigatedAway: () => void,
): FrameConnection => {
  let state:
    | { status: "waiting" }
    | { bridge: FrameBridge; status: "open" }
    | { status: "closed" } = { status: "waiting" };
  const close = () => {
    if (state.status === "open") {
      state.bridge.close();
    }
    state = { status: "closed" };
  };
  return {
    close,
    loaded: (frame) => {
      if (state.status !== "waiting" || frame === null) {
        const wasOpen = state.status === "open";
        close();
        if (wasOpen) {
          navigatedAway();
        }
        return;
      }
      const channel = new MessageChannel();
      const bridge = openFrameBridge(channel.port1, options);
      state = { bridge, status: "open" };
      // A sandboxed srcdoc document's origin is opaque: "*" is the only origin that reaches it.
      frame.postMessage({ type: FRAME_CONNECT }, "*", [channel.port2]);
      bridge.post(contextNow());
    },
    post: (message) => {
      if (state.status === "open") {
        state.bridge.post(message);
      }
    },
  };
};
