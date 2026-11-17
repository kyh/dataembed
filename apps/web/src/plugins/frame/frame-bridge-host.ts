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
  frameCallAllowed,
  frameConnectSchema,
  frameMessageSchema,
} from "@repo/contract/plugin/frame-bridge";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureUtilsAt } from "@/orpc/client";

/** More of a frame's calls than this at once are refused, not queued. */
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

type CallMessage = Extract<FrameMessage, { type: "call" }>;

const refused = (id: number, code: string, message: string): HostMessage => ({
  error: { code, message },
  id,
  ok: false,
  type: "result",
});

/**
 * The viewer's answer to a write that asks first; `busy` while they're asked about another,
 * `unshown` when the page went out of view first.
 */
type Consent = "busy" | "no" | "unshown" | "yes";

const CONSENT_REFUSALS = {
  busy: {
    code: "TOO_MANY_REQUESTS",
    message: "The viewer is being asked about another write: wait for it",
  },
  no: { code: "FORBIDDEN", message: "The viewer declined" },
  unshown: { code: "FORBIDDEN", message: "The page went out of view before the viewer answered" },
} as const satisfies Record<Exclude<Consent, "yes">, { code: string; message: string }>;

/** A query as the cache holds it, whatever it reads. */
type CachedQuery = QueryCacheNotifyEvent["query"];

/** A frame reading more distinct inputs than this stops hearing of changes to its oldest. */
export const MAX_READS_OBSERVED = 50;

/**
 * The reads a frame made most recently, each observed until the page hides or newer ones push it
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

/** What answers the frame as `options` say, while the page shows it. */
const frameServing = (options: FrameBridgeOptions, post: (message: HostMessage) => void) => {
  const unshown = new AbortController();
  const reads = frameReads(options.queryClient);
  let invalidating = false;
  let asking = false;
  // One question at a time: a frame can't stack dialogs over the page.
  const askFirst = async (name: string, input: JsonObject): Promise<Consent> => {
    if (asking) {
      return "busy";
    }
    asking = true;
    try {
      const agreed = await options.confirm(name, input, unshown.signal);
      if (unshown.signal.aborted) {
        return "unshown";
      }
      return agreed ? "yes" : "no";
    } finally {
      asking = false;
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
    },
    answer: (message: CallMessage) => answerOf(message, options, reads, askFirst),
    /** A page removed while hidden never cleans up again, so hidden it holds nothing of the cache. */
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

/**
 * Each window's first connect: the bootstrap's, posted before any author code runs, so a later one
 * from the same window comes from a page the frame navigated to, and is never taken. Heard from this
 * module's first load, before any frame exists: a first connect missed would leave the next one to
 * take. A window needn't start with the srcdoc (Safari restores a page a frame navigated to into a
 * new iframe on Back), so a connect is taken only with the nonce its host wrote.
 */
const firstConnects = new WeakMap<MessageEventSource, { nonce: string; port: MessagePort }>();
const connectsHeard = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("message", (event) => {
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
}

interface FrameConnection {
  /** Written into the document, which connects with it. */
  nonce: string;
  /**
   * The iframe loaded a document. A second in the same window is the frame having navigated
   * itself, so the bridge closes for good.
   */
  loaded: (frame: MessageEventSource | null) => "first" | "navigated";
  /** Dropped unless connected. */
  post: (message: HostMessage) => void;
  /**
   * Answers the frame until the returned function hides it with the page. Hidden, its calls wait
   * and the rest it asks is dropped, but for its latest height.
   */
  serve: (options: FrameBridgeOptions) => () => void;
}

/**
 * The bridge to an iframe's document, over the port that document made. Messages on the window
 * are read only for a frame's connect: the port is the only way in. A message that doesn't parse
 * is dropped: the frame's own bootstrap never sends one.
 */
export const frameConnection = (): FrameConnection => {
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
  // Answered whenever it finishes, the page shown or not, but only to the document that asked: a
  // document the iframe holds since numbers its calls afresh.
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
      call(message, serving, link.port);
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
  /** Takes the first connect of the iframe's window now, unless it holds it already. */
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
      const claim = () => attach(current);
      claim();
      connectsHeard.add(claim);
      if (unshownHeight !== null) {
        options.resize(unshownHeight);
        unshownHeight = null;
      }
      // What it read may have changed unheard while hidden; a document it connected to just now
      // has read nothing.
      if (link.status === "open" && link.port === held) {
        post({ type: "invalidate" });
        for (const message of waiting.splice(0)) {
          call(message, current, link.port);
        }
      }
      return () => {
        connectsHeard.delete(claim);
        if (serving === current) {
          stopServing();
        }
      };
    },
  };
};
