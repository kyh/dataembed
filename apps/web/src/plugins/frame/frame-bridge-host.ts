/*
 * The host's side of a frame panel's bridge (`@repo/contract/plugin/frame-bridge`): it answers
 * what the frame posts on its port, running only the calls `frameCallAllowed` admits, as the
 * viewer, through the app's own client and query cache. React-free.
 */
import { ORPCError } from "@orpc/client";
import { matchQuery, MutationObserver } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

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
import { procedureUtilsAt } from "@/orpc/client";

/** More of a frame's calls than this at once are refused, not queued. */
const MAX_CALLS_IN_FLIGHT = 8;

const MAX_ERROR_MESSAGE = 2000;

export interface FrameBridgeOptions {
  /** The procedures the panel declares it calls (its body's `calls`). */
  calls: readonly string[];
  /**
   * Asks the viewer before a write that may overwrite what's stored: true once they agree, false
   * once they don't or the question goes away (`signal` aborts when the bridge closes).
   */
  confirm: (call: string, input: JsonObject, signal: AbortSignal) => Promise<boolean>;
  navigate: (to: FrameNavigateTarget) => void;
  openRecord: (object: string, recordId: string) => void;
  queryClient: QueryClient;
  resize: (height: number) => void;
  toast: (message: string, tone: FrameToastTone) => void;
  /**
   * Whether the viewer is using the panel this moment: they just clicked or typed in it. Only then
   * may the frame write or take them elsewhere, so a frame that acts on its own as it opens, as
   * each viewer, does nothing.
   */
  viewerActing: () => boolean;
  /** The workspace every call acts in: the viewer's, whatever the frame's input names. */
  workspace: string;
}

export interface FrameBridge {
  /** Closes the port: the frame's pending calls never answer. */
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

/** What the frame's call answers: the procedure's output, or why it was refused. */
const answerOf = async (
  { id, input, path: name }: CallMessage,
  { calls, queryClient, viewerActing, workspace }: FrameBridgeOptions,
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
  const utils = procedureUtilsAt(verdict.path);
  try {
    // Through the query client, so a read shares the app's cache and a write applies its
    // invalidations (and toasts its refusal) as the app's own mutations do.
    const data =
      verdict.kind === "read"
        ? await queryClient.fetchQuery(utils.queryOptions({ input: variables }))
        : await new MutationObserver(queryClient, utils.mutationOptions()).mutate(variables);
    return { data, id, ok: true, type: "result" };
  } catch (error) {
    return error instanceof ORPCError
      ? refused(id, error.code, error.message.slice(0, MAX_ERROR_MESSAGE))
      : refused(id, "INTERNAL_SERVER_ERROR", "The call failed");
  }
};

/**
 * The reads among `calls` the frame may make, in its workspace: their invalidation is its cue to
 * call again.
 */
const readKeysOf = (calls: readonly string[], workspace: string) =>
  calls.flatMap((name) => {
    const verdict = frameCallAllowed(name, calls, accessAt);
    return verdict.allowed && verdict.kind === "read"
      ? [procedureUtilsAt(verdict.path).key({ input: { workspace } })]
      : [];
  });

/**
 * Answers what the frame posts on `port`, its end of the channel the host made for it, until
 * closed. A message that doesn't parse is dropped: the frame's own bootstrap never sends one.
 */
export const openFrameBridge = (port: MessagePort, options: FrameBridgeOptions): FrameBridge => {
  const closed = new AbortController();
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
      post(await answerOf(message, options, askFirst));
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
  const readKeys = readKeysOf(options.calls, options.workspace);
  // One invalidation sets off many queries' at once: the frame hears of it once.
  const unsubscribe = options.queryClient.getQueryCache().subscribe((event) => {
    if (
      invalidating ||
      event.type !== "updated" ||
      event.action.type !== "invalidate" ||
      !readKeys.some((queryKey) => matchQuery({ queryKey }, event.query))
    ) {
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
      port.removeEventListener("message", receive);
      port.close();
    },
    post,
  };
};

/** Where the host's connect message goes: the iframe's window, as its first load left it. */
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
  /** The iframe loaded a document: `frame` is its window. */
  loaded: (frame: FrameWindow | null) => void;
  /** Sends `message` to the frame, when connected (dropped before, and after closing). */
  post: (message: HostMessage) => void;
}

/**
 * A frame panel's connection, across its iframe's loads. The first load is the document the host
 * wrote, and it gets the port; any later one is the frame having navigated itself, which closes
 * the bridge for good and tells the panel (`navigatedAway`): that document isn't the one the host
 * vouched for. Messages on the window are never read, so the port is the only way in.
 */
export const frameConnection = (
  options: FrameBridgeOptions,
  /** The panel's context (and the viewer's theme) as of connecting, the frame's first message. */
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
