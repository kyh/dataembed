/**
 * The agent platform in memory, for tests: sessions with their history and live streams, the
 * events sent to them kept for asserting, and the agent's side played by the test (`emit`, or a
 * `respond` script that answers what is sent). Holds to `AgentPlatform`'s contract: a stream
 * carries only what happens after it opens, previews never reach the history, an archived session
 * takes no events, and a running one can't be deleted.
 */
import { AgentPlatformError, sessionBudgetCents } from "../agent/platform";
import type {
  AgentEvent,
  AgentPlatform,
  AgentSession,
  AgentSessionStatus,
  AgentUserEvent,
} from "../agent/platform";

type RecordedEvent = Extract<AgentEvent, { id: string }>;
type PreviewEvent = Exclude<AgentEvent, RecordedEvent>;
type Unrecorded<Event> = Event extends RecordedEvent ? Omit<Event, "id" | "processedAt"> : never;

/** An event the agent's side produces: the fake gives a recorded one its id and time. */
export type FakeAgentEvent = Unrecorded<RecordedEvent> | PreviewEvent;

/** What the agent does when `event` reaches `sessionId`: the events it produces in reply. */
export type FakeAgentScript = (
  sessionId: string,
  event: AgentUserEvent,
) => readonly FakeAgentEvent[];

export interface FakeAgentPlatform extends AgentPlatform {
  /** Plays the agent: records and streams `events`, and moves the session's status with them. */
  emit: (sessionId: string, events: readonly FakeAgentEvent[]) => void;
  /** Answers every event sent from now on with what `script` produces. */
  respond: (script: FakeAgentScript) => void;
  /** Every event sent to the session, in order. */
  sent: (sessionId: string) => readonly AgentUserEvent[];
}

interface FakeStream {
  deliver: (event: AgentEvent) => void;
  close: () => void;
}

interface FakeSession {
  session: AgentSession;
  history: RecordedEvent[];
  sent: AgentUserEvent[];
  streams: Set<FakeStream>;
}

const STATUS_OF: Readonly<Record<"rescheduled" | "running" | "terminated", AgentSessionStatus>> = {
  rescheduled: "rescheduling",
  running: "running",
  terminated: "terminated",
};

const isPreview = (event: AgentEvent | FakeAgentEvent): event is PreviewEvent =>
  event.kind === "previewStart" || event.kind === "previewDelta";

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

const settle = (fake: FakeSession, event: AgentEvent) => {
  switch (event.kind) {
    case "status": {
      fake.session.status = STATUS_OF[event.status];
      break;
    }
    case "idle": {
      fake.session.status = "idle";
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
  let script: FakeAgentScript | null = null;
  let lastId = 0;
  const nextId = (prefix: string) => {
    lastId += 1;
    return `${prefix}_fake_${lastId}`;
  };

  const sessionOf = (sessionId: string) => {
    const fake = sessions.get(sessionId);
    if (!fake) {
      throw new AgentPlatformError("notFound", `No session ${sessionId}`);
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
    const event = { ...produced, id: nextId("sevt"), processedAt: new Date().toISOString() };
    fake.history.push(event);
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
        sessions.set(session.id, { history: [], sent: [], session, streams: new Set() });
        return { ...session };
      }),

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

    respond: (next) => {
      script = next;
    },

    sendEvents: (sessionId, events) =>
      answer(() => {
        const fake = sessionOf(sessionId);
        if (fake.session.archivedAt !== null) {
          throw new AgentPlatformError("conflict", `Session ${sessionId} is archived`);
        }
        return events.map((event) => {
          fake.sent.push(event);
          const { id } = record(fake, echoOf(event));
          if (script) {
            play(fake, script(sessionId, event));
          }
          return id;
        });
      }),

    sent: (sessionId) => [...sessionOf(sessionId).sent],

    streamEvents: (sessionId, options) =>
      answer(() => subscribe(sessionOf(sessionId), options?.previews ?? false, options?.signal)),
  };
};
