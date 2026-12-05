import { ORPCError } from "@orpc/server";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { Client, ClientError, SessionNotActiveError } from "eve/client";
import type { ReconnectOptions, SessionStreamEvent } from "eve/client";
import { z } from "zod";

import { APP_URL } from "../auth/app-url.ts";
import { env } from "../env.ts";
import type { EveTokenSubject } from "./eve-token.ts";
import { eveOperationId, mintEveToken } from "./eve-token.ts";
import { JOB_ENDED_ROUTE } from "./job-events.ts";

/** One event of an eve session's stream, where it was recorded (`meta.position`) attached. */
export type EveStreamEvent = SessionStreamEvent;

/** Whom a call acts for, and where: what its token carries. */
export type AgentCaller = Omit<EveTokenSubject, "eveSessionId">;

export interface AgentMessage {
  text: string;
  /** What the person is looking at: the model reads it this turn only, and history never keeps it. */
  pageContext?: JsonObject;
}

/** A stream follows until the session ends, however many of eve's responses that takes. */
interface AgentStreamOptions {
  /** The first line to read; negative counts back from the tail. */
  startIndex?: number;
  signal?: AbortSignal;
}

export type AgentPlatformFailure = "ended" | "refused" | "rejected" | "unavailable";

export class AgentPlatformError extends Error {
  readonly failure: AgentPlatformFailure;

  constructor(failure: AgentPlatformFailure, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AgentPlatformError";
    this.failure = failure;
  }
}

export const isEveSessionEnded = (cause: unknown) =>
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
      const exhaustive: never = cause.failure;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** A new eve session, and the delivery its first message is. */
export interface EveSessionCreated {
  deliveryId: string;
  eveSessionId: string;
}

export interface AgentPlatform {
  /**
   * Creates the caller's numbered eve session and starts its first turn. A retry answers the same
   * eve session and delivery, never a second one.
   */
  createEveSession: (caller: AgentCaller, message: AgentMessage) => Promise<EveSessionCreated>;
  /**
   * Steers a running turn, or starts the next one. Answers the message's delivery id: the one the
   * session's stream records it as consumed under.
   */
  send: (caller: AgentCaller, sessionId: string, message: AgentMessage) => Promise<string>;
  /** Stops the running turn and the tasks it started; an idle session ignores it. */
  cancel: (caller: AgentCaller, sessionId: string) => Promise<void>;
  /** Summarizes the session's history once its running turn ends, adding no message. */
  compact: (caller: AgentCaller, sessionId: string) => Promise<void>;
  /** Retires the eve session for good, stopping whatever it runs: "gone" when it already was. */
  end: (caller: AgentCaller, sessionId: string) => Promise<"ended" | "gone">;
  /**
   * Tells the agent that the caller's job ended, so every session subscribed to its `job.ended`
   * hears it (`agent/channels/jobs.ts`).
   */
  jobEnded: (caller: AgentCaller) => Promise<void>;
  /** What the session recorded through its tail, read once: what its hooks were handed. */
  snapshot: (caller: AgentCaller, sessionId: string) => Promise<readonly EveStreamEvent[]>;
  stream: (
    caller: AgentCaller,
    sessionId: string,
    options?: AgentStreamOptions,
  ) => AsyncIterable<EveStreamEvent>;
}

const SESSION_ENDED_CODES = new Set(["session_expired", "session_not_active", "session_stranded"]);

const refusalSchema = z.object({ error: z.string().min(1) });

const refusalMessage = (body: string) => {
  try {
    return refusalSchema.safeParse(JSON.parse(body)).data?.error ?? null;
  } catch {
    return null;
  }
};

const failureOf = (error: ClientError) => {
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
    return new AgentPlatformError(cause.retryable ? "unavailable" : "ended", cause.message, {
      cause,
    });
  }

  return cause instanceof TypeError
    ? new AgentPlatformError("unavailable", cause.message, { cause })
    : cause;
};

const calling = async <T>(request: () => Promise<T>) => {
  try {
    return await request();
  } catch (error) {
    throw platformError(error);
  }
};

type DeploymentEnv = Pick<typeof env, "VERCEL_AUTOMATION_BYPASS_SECRET">;

const bypassHeadersOf = ({ VERCEL_AUTOMATION_BYPASS_SECRET: secret }: DeploymentEnv) => {
  const headers: Record<string, string> =
    secret === undefined ? {} : { "x-vercel-protection-bypass": secret };

  return headers;
};

const createdSchema = z
  .object({ deliveryId: z.string().min(1), sessionId: z.string().min(1) })
  .transform(({ deliveryId, sessionId }) => ({ deliveryId, eveSessionId: sessionId }));

const STREAM_RECONNECT: ReconnectOptions = { retryableStatuses: [425, 500, 502, 503, 504] };

const pageContextOf = ({ pageContext }: AgentMessage) =>
  pageContext === undefined || Object.keys(pageContext).length === 0
    ? {}
    : { clientContext: pageContext };

export const deploymentAgentPlatform = (source: DeploymentEnv = env) => {
  const headers = bypassHeadersOf(source);

  const clientFor = (caller: AgentCaller, eveSessionId: string | null) =>
    new Client({
      auth: { bearer: async () => await mintEveToken({ ...caller, eveSessionId }) },
      baseUrl: APP_URL,
      headers,
    });

  return {
    cancel: async (caller, sessionId) => {
      await calling(async () => {
        await clientFor(caller, sessionId).sessions.attach(sessionId).cancel();
      });
    },

    compact: async (caller, sessionId) => {
      await calling(async () => {
        await clientFor(caller, sessionId).sessions.attach(sessionId).compact();
      });
    },

    createEveSession: async (caller, message) =>
      await calling(async () => {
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

    jobEnded: async (caller) => {
      await calling(async () => {
        const response = await clientFor(caller, null).fetch(JOB_ENDED_ROUTE, { method: "POST" });

        if (!response.ok) {
          throw new ClientError(response.status, await response.text(), response.headers);
        }
      });
    },

    send: async (caller, sessionId, message) =>
      await calling(async () => {
        const session = clientFor(caller, sessionId).sessions.attach(sessionId);
        const { deliveryId } = await session.send(message.text, pageContextOf(message));

        return deliveryId;
      }),

    snapshot: async (caller, sessionId) =>
      await calling(async () => {
        const { events } = await clientFor(caller, sessionId).sessions.attach(sessionId).snapshot();

        return events;
      }),

    stream: (caller, sessionId, { signal, startIndex = 0 } = {}) => ({
      [Symbol.asyncIterator]: async function* events() {
        const session = clientFor(caller, sessionId).sessions.attach(sessionId);

        try {
          yield* session.stream({ reconnect: STREAM_RECONNECT, signal, startIndex });
        } catch (error) {
          throw platformError(error);
        }
      },
    }),
  } satisfies AgentPlatform;
};
