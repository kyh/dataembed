// The only module that imports eve's client: no client shape reaches a router or the relay, and
// tests swap in `testing/fake-agent-platform.ts`. The agent is a service of its own beside the app
// (`apps/web/agent`, served under /eve/v1), so every call is HTTP, signed with a token minted for
// that call alone (`eve-token.ts`).
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { ORPCError } from "@orpc/server";
import { Client, ClientError, SessionNotActiveError } from "eve/client";
import type { ReconnectOptions, SessionStreamEvent } from "eve/client";
import { z } from "zod";

import { APP_URL } from "../auth/app-url";
import type { EveTokenSubject } from "./eve-token";
import { eveOperationId, mintEveToken } from "./eve-token";

/** One event of an eve session's stream, where it was recorded (`meta.position`) attached. */
export type AgentStreamEvent = SessionStreamEvent;

/** Whom a call acts for, and where: what its token carries. */
export type AgentCaller = Omit<EveTokenSubject, "eveSessionId">;

export interface AgentMessage {
  text: string;
  /** What the person is looking at: the model reads it this turn only, and history never keeps it. */
  pageContext?: JsonObject;
}

interface AgentStreamOptions {
  /** The first line to read; negative counts back from the tail. */
  startIndex?: number;
  /**
   * False reads what is recorded and stops; true (the default) follows until the session ends,
   * however many of eve's responses that takes.
   */
  follow?: boolean;
  signal?: AbortSignal;
}

export type AgentPlatformFailure =
  /** The eve session can take nothing more: ended, expired, or stranded on another eve version. */
  | "ended"
  /** Our own channel refused the call: the session was retired or can't act now. */
  | "refused"
  | "rejected"
  | "unavailable";

export class AgentPlatformError extends Error {
  readonly failure: AgentPlatformFailure;

  constructor(failure: AgentPlatformFailure, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AgentPlatformError";
    this.failure = failure;
  }
}

export const isSessionEnded = (cause: unknown) =>
  cause instanceof AgentPlatformError && cause.failure === "ended";

/** Every failure is logged: a caller that can word one for the person maps it before this. */
export const agentPlatformClientError = (cause: AgentPlatformError) => {
  console.error("[agent] eve failed a call", cause);
  switch (cause.failure) {
    case "unavailable": {
      return new ORPCError("SERVICE_UNAVAILABLE", {
        cause,
        message: "The agent didn't answer. Try again in a moment.",
      });
    }
    case "refused": {
      return new ORPCError("PRECONDITION_FAILED", { cause, message: cause.message });
    }
    case "ended":
    case "rejected": {
      return new ORPCError("CONFLICT", {
        cause,
        message: "The agent refused that: its session may have ended. Try again.",
      });
    }
    default: {
      throw cause.failure satisfies never;
    }
  }
};

/** A new eve session, and the delivery its first message is. */
export interface AgentSessionCreated {
  deliveryId: string;
  sessionId: string;
}

export interface AgentPlatform {
  /**
   * Creates the caller's numbered eve session and starts its first turn. A retry answers the same
   * eve session and delivery, never a second one.
   */
  createSession: (caller: AgentCaller, message: AgentMessage) => Promise<AgentSessionCreated>;
  /**
   * Steers a running turn, or starts the next one. Answers the message's delivery id: the one the
   * session's stream records it as consumed under.
   */
  send: (caller: AgentCaller, sessionId: string, message: AgentMessage) => Promise<string>;
  /** Stops the running turn and the tasks it started; an idle session ignores it. */
  cancel: (caller: AgentCaller, sessionId: string) => Promise<void>;
  /** Retires the eve session for good, stopping whatever it runs: "gone" when it already was. */
  end: (caller: AgentCaller, sessionId: string) => Promise<"ended" | "gone">;
  stream: (
    caller: AgentCaller,
    sessionId: string,
    options?: AgentStreamOptions,
  ) => AsyncIterable<AgentStreamEvent>;
}

const SESSION_ENDED_CODES = new Set(["session_expired", "session_not_active", "session_stranded"]);

const refusalSchema = z.object({ error: z.string().min(1) });

const refusalMessage = (body: string) => {
  try {
    return refusalSchema.safeParse(JSON.parse(body)).data?.error ?? null;
  } catch {
    // Not JSON: a proxy's page, not our channel's answer.
    return null;
  }
};

const failureOf = (error: ClientError): AgentPlatformError => {
  if (SESSION_ENDED_CODES.has(error.code) || error.status === 404 || error.status === 410) {
    return new AgentPlatformError("ended", error.message, { cause: error });
  }
  switch (error.status) {
    case 400:
    case 413:
    case 422: {
      return new AgentPlatformError("rejected", error.message, { cause: error });
    }
    case 401:
    case 403: {
      const message = refusalMessage(error.body) ?? "The agent refused this session's call.";
      return new AgentPlatformError("refused", message, { cause: error });
    }
    default: {
      return new AgentPlatformError("unavailable", error.message, { cause: error });
    }
  }
};

const platformError = (cause: unknown) => {
  if (ClientError.is(cause)) {
    return failureOf(cause);
  }
  if (SessionNotActiveError.is(cause)) {
    return new AgentPlatformError("ended", cause.message, { cause });
  }
  return cause instanceof TypeError
    ? new AgentPlatformError("unavailable", cause.message, { cause })
    : cause;
};

const calling = async <T>(request: () => Promise<T>): Promise<T> => {
  try {
    return await request();
  } catch (error) {
    throw platformError(error);
  }
};

/** A preview behind Vercel's deployment protection lets the app reach its own agent only so. */
const bypassHeaders = (): Record<string, string> => {
  const secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  return secret === undefined ? {} : { "x-vercel-protection-bypass": secret };
};

const clientFor = (caller: AgentCaller, eveSessionId: string | null) =>
  new Client({
    auth: { bearer: () => mintEveToken({ ...caller, eveSessionId }) },
    baseUrl: APP_URL,
    headers: bypassHeaders(),
  });

const createdSchema = z.object({ deliveryId: z.string().min(1), sessionId: z.string().min(1) });

/**
 * eve ends every stream response after a minute, its lease, and its client then opens the next
 * from where it read to. An open is tried again only when the deployment faltered: eve's own list
 * without 404 and 409, which say the session ended and so fail at once.
 */
const STREAM_RECONNECT: ReconnectOptions = { retryableStatuses: [425, 500, 502, 503, 504] };

/**
 * A bounded read runs where a caller waits, so it gives up after three tries where a following
 * read keeps on: an open that fails is tried three times, and so is a read that disconnects or
 * stalls (eve waits half a minute for a line), each with eve's own short pauses; a lease's end is
 * neither. Its caller bounds the whole of it with a signal.
 */
const BOUNDED_READ_RECONNECT: ReconnectOptions = {
  ...STREAM_RECONNECT,
  baseDelayMs: 100,
  maxAttempts: 3,
  maxDelayMs: 200,
};

const pageContextOf = ({ pageContext }: AgentMessage) =>
  pageContext === undefined || Object.keys(pageContext).length === 0
    ? {}
    : { clientContext: pageContext };

export const deploymentAgentPlatform = (): AgentPlatform => ({
  cancel: (caller, sessionId) =>
    calling(async () => {
      await clientFor(caller, sessionId).sessions.attach(sessionId).cancel();
    }),

  // The client takes no operationId, so the create goes through its raw fetch.
  createSession: (caller, message) =>
    calling(async () => {
      const response = await clientFor(caller, null).fetch("/eve/v1/session", {
        body: JSON.stringify({
          ...pageContextOf(message),
          message: message.text,
          operationId: eveOperationId(caller.agentSessionId, caller.eveSessionNumber),
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      const body = await response.text();
      if (!response.ok) {
        throw new ClientError(response.status, body, response.headers);
      }
      return createdSchema.parse(JSON.parse(body));
    }),

  end: async (caller, sessionId) => {
    try {
      await clientFor(caller, sessionId).sessions.attach(sessionId).end();
      return "ended";
    } catch (error) {
      const failure = platformError(error);
      if (failure instanceof AgentPlatformError && failure.failure === "ended") {
        return "gone";
      }
      throw failure;
    }
  },

  send: (caller, sessionId, message) =>
    calling(async () => {
      const session = clientFor(caller, sessionId).sessions.attach(sessionId);
      const { deliveryId } = await session.send(message.text, pageContextOf(message));
      return deliveryId;
    }),

  stream: (caller, sessionId, { follow = true, signal, startIndex = 0 } = {}) => ({
    [Symbol.asyncIterator]: async function* events() {
      const session = clientFor(caller, sessionId).sessions.attach(sessionId);
      try {
        yield* session.stream({
          follow,
          reconnect: follow ? STREAM_RECONNECT : BOUNDED_READ_RECONNECT,
          signal,
          startIndex,
        });
      } catch (error) {
        throw platformError(error);
      }
    },
  }),
});
