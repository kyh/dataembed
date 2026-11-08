/**
 * The agent platform in memory, for tests: sessions with their history and live streams, vaults
 * with their credentials, signed webhook deliveries, the events sent kept for asserting, and the
 * agent's side played by the test (`emit`, or a `respond` script that answers what is sent).
 * Holds to `AgentPlatform`'s contract as the platform documents it:
 * - A stream carries only what happens after it opens; previews never reach the history.
 * - An event we send streams twice under one id, queued (processedAt null) and then processed;
 *   a custom tool result is processed on receipt, so once. The history keeps one entry per id.
 * - An idle session waiting on us (requiresAction) or paused at its budget takes only settle
 *   events (tool confirmations and results, interrupts). An interrupt at the budget is dropped
 *   unseen; only a raised budget resumes it.
 * - An archived session takes no events, a running one can't be deleted, and a vault holds one
 *   credential per MCP server.
 */
import { randomBytes } from "node:crypto";

import { AgentPlatformError, sessionBudgetCents } from "../agent/platform";
import type {
  AgentEvent,
  AgentPlatform,
  AgentSession,
  AgentSessionStatus,
  AgentStopReason,
  AgentUserEvent,
  AgentVault,
  AgentWebhookEvent,
} from "../agent/platform";

type RecordedEvent = Extract<AgentEvent, { id: string }>;
type PreviewEvent = Exclude<AgentEvent, RecordedEvent>;
type Recording = Pick<RecordedEvent, "id" | "processedAt">;
type Unrecorded<Event> = Event extends RecordedEvent
  ? Omit<Event, keyof Recording> & Partial<Recording>
  : never;

/**
 * An event the agent's side produces: the fake gives a recorded one its id and the time unless it
 * names them. An `id` already recorded delivers that event again, as the platform's second echo
 * does; `processedAt: null` is one still queued.
 */
export type FakeAgentEvent = Unrecorded<RecordedEvent> | PreviewEvent;

/** What the agent does when `event` reaches `sessionId`: the events it produces in reply. */
export type FakeAgentScript = (
  sessionId: string,
  event: AgentUserEvent,
) => readonly FakeAgentEvent[];

/** A credential as stored, token and all: the real platform never reads one back. */
export interface FakeCredential {
  id: string;
  mcpServerUrl: string;
  token: string;
}

export interface FakeAgentPlatform extends AgentPlatform {
  /** Plays the agent: records and streams `events`, and moves the session's status with them. */
  emit: (sessionId: string, events: readonly FakeAgentEvent[]) => void;
  /** Answers every event sent from now on with what `script` produces. */
  respond: (script: FakeAgentScript) => void;
  /** Every event sent to the session, in order. */
  sent: (sessionId: string) => readonly AgentUserEvent[];
  /** The vault's credentials, with the tokens they hold now. */
  credentials: (vaultId: string) => readonly FakeCredential[];
  /** A delivery of `event` as the platform posts it, signed with `signingKey`. */
  signWebhook: (event: AgentWebhookEvent, signingKey: string) => { body: string; headers: Headers };
}

interface FakeStream {
  deliver: (event: AgentEvent) => void;
  close: () => void;
}

/** What an idle session waits on before it takes new work. */
type Pause = { kind: "requiresAction"; eventIds: Set<string> } | { kind: "budgetReached" };

interface FakeSession {
  session: AgentSession;
  history: RecordedEvent[];
  pause: Pause | null;
  sent: AgentUserEvent[];
  streams: Set<FakeStream>;
}

interface FakeVault {
  vault: AgentVault;
  credentials: Map<string, FakeCredential>;
}

interface FakeDelivery {
  body: string;
  event: AgentWebhookEvent;
  signature: string;
}

const STATUS_OF: Readonly<Record<"rescheduled" | "running" | "terminated", AgentSessionStatus>> = {
  rescheduled: "rescheduling",
  running: "running",
  terminated: "terminated",
};

const isPreview = (event: AgentEvent | FakeAgentEvent): event is PreviewEvent =>
  event.kind === "previewStart" || event.kind === "previewDelta";

/** Resolves work in progress rather than starting new work: all a paused session takes. */
const isSettle = (event: AgentUserEvent) => event.kind !== "message" && event.kind !== "system";

const signatureOf = (signingKey: string) => `v1,fake-${signingKey}`;

/** `work`'s result as the real platform gives it: later, with a failure as the rejection. */
const answer = <T>(work: () => T): Promise<T> => {
  try {
    return Promise.resolve(work());
  } catch (error) {
    return Promise.reject(error);
  }
};

/** The echo the platform records for an event we sent. */
const echoOf = (event: AgentUserEvent): Unrecorded<RecordedEvent> => {
  switch (event.kind) {
    case "message": {
      return { kind: "userMessage", text: event.text };
    }
    case "system": {
      return { kind: "systemMessage", text: event.text };
    }
    case "interrupt": {
      return { kind: "other", type: "user.interrupt" };
    }
    case "toolConfirmation": {
      return { kind: "toolConfirmation", result: event.result, toolUseId: event.toolUseId };
    }
    case "customToolResult": {
      return {
        isError: event.isError,
        kind: "toolResult",
        text: event.text,
        toolUseId: event.toolUseId,
      };
    }
    default: {
      const unknownEvent: never = event;
      return unknownEvent;
    }
  }
};

const pauseOf = (reason: AgentStopReason): Pause | null => {
  switch (reason.kind) {
    case "requiresAction": {
      return { eventIds: new Set(reason.eventIds), kind: "requiresAction" };
    }
    case "budgetReached": {
      return { kind: "budgetReached" };
    }
    default: {
      return null;
    }
  }
};

const settle = (fake: FakeSession, event: AgentEvent) => {
  switch (event.kind) {
    case "status": {
      fake.session.status = STATUS_OF[event.status];
      fake.pause = null;
      break;
    }
    case "idle": {
      fake.session.status = "idle";
      fake.pause = pauseOf(event.stopReason);
      break;
    }
    case "usage": {
      fake.session.costCents = event.costCents;
      break;
    }
    default: {
      break;
    }
  }
};

/** What a settle event we sent resolves of the session's wait on us. */
const resolve = (fake: FakeSession, event: AgentUserEvent) => {
  const { pause } = fake;
  if (pause?.kind !== "requiresAction") {
    return;
  }
  if (event.kind === "toolConfirmation" || event.kind === "customToolResult") {
    pause.eventIds.delete(event.toolUseId);
  }
  if (event.kind === "interrupt" || pause.eventIds.size === 0) {
    fake.pause = null;
  }
};

const patched = (
  metadata: Readonly<Record<string, string>>,
  patch: Readonly<Record<string, string | null>>,
) => {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...metadata, ...patch })) {
    if (value !== null) {
      next[key] = value;
    }
  }
  return next;
};

/** A live stream of `fake`'s events from now on, until aborted, left or the session deleted. */
const subscribe = (
  fake: FakeSession,
  previews: boolean,
  signal: AbortSignal | undefined,
): AsyncIterable<AgentEvent> => {
  const queue: AgentEvent[] = [];
  let arrived = Promise.withResolvers<null>();
  let closed = signal?.aborted ?? false;
  const stream: FakeStream = {
    close: () => {
      closed = true;
      fake.streams.delete(stream);
      signal?.removeEventListener("abort", stream.close);
      arrived.resolve(null);
    },
    deliver: (event) => {
      if (previews || !isPreview(event)) {
        queue.push(event);
        arrived.resolve(null);
      }
    },
  };
  if (!closed) {
    fake.streams.add(stream);
    signal?.addEventListener("abort", stream.close, { once: true });
  }
  return (async function* liveEvents() {
    try {
      for (;;) {
        const next = queue.shift();
        if (next) {
          yield next;
        } else if (closed) {
          return;
        } else {
          await arrived.promise;
          arrived = Promise.withResolvers<null>();
        }
      }
    } finally {
      stream.close();
    }
  })();
};

export interface FakeAgentPlatformOptions {
  /** The agent version a session runs when it pins none. */
  agentVersion?: number;
}

export const createFakeAgentPlatform = ({
  agentVersion = 1,
}: FakeAgentPlatformOptions = {}): FakeAgentPlatform => {
  const sessions = new Map<string, FakeSession>();
  const vaults = new Map<string, FakeVault>();
  const deliveries = new Map<string, FakeDelivery>();
  let script: FakeAgentScript | null = null;
  // Rows store a session's id under a unique key, and test files share a database: each fake's
  // ids are its own, as the platform's are.
  const instance = randomBytes(4).toString("hex");
  let lastId = 0;
  const nextId = (prefix: string) => {
    lastId += 1;
    return `${prefix}_fake${instance}_${lastId}`;
  };

  const sessionOf = (sessionId: string) => {
    const fake = sessions.get(sessionId);
    if (!fake) {
      throw new AgentPlatformError("notFound", `No session ${sessionId}`);
    }
    return fake;
  };

  const vaultOf = (vaultId: string) => {
    const fake = vaults.get(vaultId);
    if (!fake) {
      throw new AgentPlatformError("notFound", `No vault ${vaultId}`);
    }
    return fake;
  };

  const publish = (fake: FakeSession, event: AgentEvent) => {
    settle(fake, event);
    for (const stream of fake.streams) {
      stream.deliver(event);
    }
  };

  const record = (fake: FakeSession, produced: Unrecorded<RecordedEvent>): RecordedEvent => {
    const event: RecordedEvent = {
      ...produced,
      id: produced.id ?? nextId("sevt"),
      processedAt:
        produced.processedAt === undefined ? new Date().toISOString() : produced.processedAt,
    };
    const kept = fake.history.findIndex(({ id }) => id === event.id);
    if (kept === -1) {
      fake.history.push(event);
    } else {
      fake.history[kept] = event;
    }
    publish(fake, event);
    return event;
  };

  const play = (fake: FakeSession, events: readonly FakeAgentEvent[]) => {
    for (const event of events) {
      if (isPreview(event)) {
        publish(fake, event);
      } else {
        record(fake, event);
      }
    }
  };

  /** Echoes an event we sent as the platform does; answers the id it gave it. */
  const echo = (fake: FakeSession, event: AgentUserEvent): string => {
    if (event.kind === "interrupt" && fake.pause?.kind === "budgetReached") {
      return nextId("sevt");
    }
    const produced = echoOf(event);
    if (event.kind === "customToolResult") {
      return record(fake, produced).id;
    }
    const { id } = record(fake, { ...produced, processedAt: null });
    record(fake, { ...produced, id });
    return id;
  };

  return {
    archiveSession: (sessionId) =>
      answer(() => {
        const fake = sessionOf(sessionId);
        fake.session.archivedAt ??= new Date().toISOString();
      }),

    createSession: (input) =>
      answer(() => {
        const session: AgentSession = {
          agentVersion: input.agentVersion ?? agentVersion,
          archivedAt: null,
          budgetCents: sessionBudgetCents(input.budgetCents),
          costCents: null,
          createdAt: new Date().toISOString(),
          id: nextId("sesn"),
          metadata: { ...input.metadata },
          status: "idle",
          title: input.title,
          vaultIds: [...input.vaultIds],
        };
        sessions.set(session.id, {
          history: [],
          pause: null,
          sent: [],
          session,
          streams: new Set(),
        });
        return { ...session };
      }),

    createVault: (input) =>
      answer(() => {
        const vault: AgentVault = {
          createdAt: new Date().toISOString(),
          displayName: input.displayName,
          id: nextId("vlt"),
          metadata: { ...input.metadata },
        };
        vaults.set(vault.id, { credentials: new Map(), vault });
        return { ...vault };
      }),

    credentials: (vaultId) =>
      [...vaultOf(vaultId).credentials.values()].map((credential) => ({ ...credential })),

    deleteSession: (sessionId) =>
      answer(() => {
        const fake = sessions.get(sessionId);
        if (!fake) {
          return "gone";
        }
        if (fake.session.status === "running") {
          throw new AgentPlatformError("conflict", `Session ${sessionId} is running`);
        }
        sessions.delete(sessionId);
        for (const stream of fake.streams) {
          stream.close();
        }
        return "deleted";
      }),

    deleteVault: (vaultId) => answer(() => (vaults.delete(vaultId) ? "deleted" : "gone")),

    emit: (sessionId, events) => {
      play(sessionOf(sessionId), events);
    },

    getSession: (sessionId) =>
      answer(() => {
        const fake = sessions.get(sessionId);
        return fake ? { ...fake.session } : null;
      }),

    async *listEvents(sessionId, options) {
      const history = [...sessionOf(sessionId).history];
      yield* options?.order === "desc" ? history.toReversed() : history;
    },

    putCredential: (vaultId, input) =>
      answer(() => {
        const { credentials } = vaultOf(vaultId);
        for (const credential of credentials.values()) {
          if (credential.mcpServerUrl === input.mcpServerUrl) {
            throw new AgentPlatformError(
              "conflict",
              `Vault ${vaultId} has a credential for ${input.mcpServerUrl}`,
            );
          }
        }
        const id = nextId("vcrd");
        credentials.set(id, { id, mcpServerUrl: input.mcpServerUrl, token: input.token });
        return id;
      }),

    respond: (next) => {
      script = next;
    },

    sendEvents: (sessionId, events) =>
      answer(() => {
        const fake = sessionOf(sessionId);
        if (fake.session.archivedAt !== null) {
          throw new AgentPlatformError("conflict", `Session ${sessionId} is archived`);
        }
        if (fake.pause !== null && !events.every(isSettle)) {
          throw new AgentPlatformError(
            "rejected",
            `Session ${sessionId} is paused (${fake.pause.kind}): it takes only settle events`,
          );
        }
        return events.map((event) => {
          fake.sent.push(event);
          const id = echo(fake, event);
          resolve(fake, event);
          if (script) {
            play(fake, script(sessionId, event));
          }
          return id;
        });
      }),

    sent: (sessionId) => [...sessionOf(sessionId).sent],

    signWebhook: (event, signingKey) => {
      const body = JSON.stringify(event);
      const signature = signatureOf(signingKey);
      deliveries.set(event.id, { body, event: { ...event }, signature });
      return {
        body,
        headers: new Headers({
          "webhook-id": event.id,
          "webhook-signature": signature,
          "webhook-timestamp": String(Math.floor(Date.now() / 1000)),
        }),
      };
    },

    streamEvents: (sessionId, options) =>
      answer(() => subscribe(sessionOf(sessionId), options?.previews ?? false, options?.signal)),

    unwrapWebhook: (body, headers, signingKey) => {
      const delivery = deliveries.get(headers.get("webhook-id") ?? "");
      if (
        delivery?.body !== body ||
        headers.get("webhook-signature") !== signatureOf(signingKey) ||
        delivery.signature !== signatureOf(signingKey)
      ) {
        throw new AgentPlatformError("unauthorized", "The webhook delivery doesn't verify");
      }
      return { ...delivery.event };
    },

    updateCredential: (vaultId, credentialId, token) =>
      answer(() => {
        const credential = vaultOf(vaultId).credentials.get(credentialId);
        if (!credential) {
          throw new AgentPlatformError("notFound", `No credential ${credentialId} in ${vaultId}`);
        }
        credential.token = token;
      }),

    updateSession: (sessionId, input) =>
      answer(() => {
        const fake = sessionOf(sessionId);
        const { session } = fake;
        if (input.budgetCents !== undefined) {
          const budgetCents = sessionBudgetCents(input.budgetCents);
          if (budgetCents <= (session.costCents ?? 0)) {
            throw new AgentPlatformError(
              "rejected",
              `Session ${sessionId} spent ${session.costCents ?? 0}¢: a budget of ${budgetCents}¢ isn't above it`,
            );
          }
          session.budgetCents = budgetCents;
        }
        if (input.title !== undefined) {
          session.title = input.title;
        }
        if (input.metadata !== undefined) {
          session.metadata = patched(session.metadata, input.metadata);
        }
        if (input.budgetCents !== undefined && fake.pause?.kind === "budgetReached") {
          record(fake, { kind: "status", status: "running" });
        }
        return { ...session };
      }),
  };
};
