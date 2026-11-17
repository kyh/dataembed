// Holds to `AgentPlatform`'s contract as eve documents it, so a test against it holds for the real
// one: a create is keyed by its operationId, so a retry answers the same session and delivery; a
// message is answered with the delivery id its turn records it as consumed under; a recorded line and
// its facts never move, and a progress record takes a line of its own; a stream reads from its start
// line and waits until the session ends (the minute's lease eve gives each response is
// the real platform's to renew: `platform.test.ts`); a compaction waits for the running turn and
// adds no message; an ended session takes nothing more, but is still read. Each fact goes to the
// hook as eve's `*` hook gets it, after its line is saved.
import { randomBytes } from "node:crypto";

import type { Fact, Progress } from "eve/events";

import type { EvePrincipal } from "../agent/eve-admission";
import { eveOperationId } from "../agent/eve-token";
import type {
  AgentCaller,
  AgentMessage,
  AgentPlatform,
  AgentSessionCreated,
  AgentStreamEvent,
} from "../agent/platform";
import { AgentPlatformError } from "../agent/platform";

export interface FakeHookCall {
  auth: EvePrincipal;
  event: Fact;
  eveSessionId: string;
  position: { index: number; line: number };
}

type FakeAgentHook = (call: FakeHookCall) => Promise<void>;

/** The lines a turn records after a message reaches it. */
type FakeAgentScript = (message: AgentMessage, turnId: string) => readonly (readonly Fact[])[];

interface FakeEveSession {
  caller: AgentCaller;
  /** How many cancels reached a running turn. */
  cancels: number;
  ended: boolean;
  events: readonly AgentStreamEvent[];
  sent: readonly AgentMessage[];
}

export interface FakeAgentPlatform extends AgentPlatform {
  /** Records `facts` as one line, as the session's turn would. */
  record: (sessionId: string, facts: readonly Fact[]) => Promise<void>;
  progress: (sessionId: string, record: Progress) => void;
  /** Ends the session as its idle timeout or an eve upgrade would. */
  expire: (sessionId: string) => Promise<void>;
  /** The next call fails so, whatever it is. */
  failNext: (failure: AgentPlatformError["failure"]) => void;
  onFact: (hook: FakeAgentHook) => void;
  respond: (script: FakeAgentScript) => void;
  session: (sessionId: string) => FakeEveSession;
  /** The eve session made for a thread's or job's `eveSessionNumber`. */
  sessionFor: (agentSessionId: string, eveSessionNumber: number) => string | undefined;
}

interface Follower {
  wake: () => void;
}

interface SessionState {
  caller: AgentCaller;
  cancels: number;
  /** Compactions asked for while a turn ran, which run once it settles. */
  compactionsQueued: number;
  ended: boolean;
  events: AgentStreamEvent[];
  followers: Set<Follower>;
  lines: number;
  sent: AgentMessage[];
  /** The running turn, or null at rest. */
  turnId: string | null;
}

/** The caller as eve hands it to a hook or tool, once the channel admitted its token. */
export const eveAuthOf = (caller: AgentCaller): EvePrincipal => ({
  attributes: {
    agentSessionId: caller.agentSessionId,
    eveSessionNumber: String(caller.eveSessionNumber),
    organizationId: caller.organizationId,
  },
  authenticator: "dataembed",
  issuer: "dataembed",
  principalId: caller.userId,
  principalType: "user",
  subject: caller.userId,
});

/** An agent message and the turn's settle: what a turn that answers in words records. */
export const replyLines = (text: string, turnId: string): readonly (readonly Fact[])[] => [
  [
    {
      data: { kind: "text", partId: `part_${turnId}`, phase: "reply", value: text },
      scope: { turnId },
      type: "content.completed",
    },
  ],
  [{ data: { outcome: "completed", turnId }, type: "turn.settled" }],
];

export const createFakeAgentPlatform = (): FakeAgentPlatform => {
  const sessions = new Map<string, SessionState>();
  const byOperation = new Map<string, AgentSessionCreated>();
  let hook: FakeAgentHook | null = null;
  let script: FakeAgentScript | null = null;
  let failure: AgentPlatformError["failure"] | null = null;
  // Rows store an eve session's id under a unique key, and test files share a database: each
  // fake's ids are its own, as eve's are.
  const instance = randomBytes(4).toString("hex");
  let lastId = 0;
  const nextId = (prefix: string) => {
    lastId += 1;
    return `${prefix}_fake${instance}_${lastId}`;
  };

  const failing = () => {
    if (failure !== null) {
      const failed = failure;
      failure = null;
      throw new AgentPlatformError(failed, `The fake failed this call (${failed}).`);
    }
  };

  const stateOf = (sessionId: string) => {
    const state = sessions.get(sessionId);
    if (!state) {
      throw new AgentPlatformError("ended", `No session ${sessionId}`);
    }
    return state;
  };

  const live = (sessionId: string) => {
    const state = stateOf(sessionId);
    if (state.ended) {
      throw new AgentPlatformError("ended", `Session ${sessionId} has ended`);
    }
    return state;
  };

  const wake = (state: SessionState) => {
    for (const follower of state.followers) {
      follower.wake();
    }
  };

  const compactionLines = (): readonly (readonly Fact[])[] => {
    const changeId = nextId("chg");
    const cause = { deliveryId: nextId("dlv") };
    return [
      [{ data: { cause, changeId, kind: "compaction" }, type: "context.started" }],
      [{ data: { changeId, kind: "compaction", outcome: "completed" }, type: "context.settled" }],
    ];
  };

  const record = async (sessionId: string, facts: readonly Fact[]) => {
    const state = stateOf(sessionId);
    const line = state.lines;
    state.lines += 1;
    const at = new Date().toISOString();
    for (const [index, fact] of facts.entries()) {
      if (fact.type === "turn.started") {
        state.turnId = fact.data.turnId;
      } else if (fact.type === "turn.settled") {
        state.turnId = null;
      } else if (fact.type === "session.ended") {
        state.ended = true;
      }
      state.events.push({ ...fact, meta: { at, position: { index, line } } });
    }
    wake(state);
    for (const [index, event] of facts.entries()) {
      await hook?.({
        auth: eveAuthOf(state.caller),
        eveSessionId: sessionId,
        event,
        position: { index, line },
      });
    }
    while (state.turnId === null && state.compactionsQueued > 0) {
      state.compactionsQueued -= 1;
      for (const step of compactionLines()) {
        await record(sessionId, step);
      }
    }
  };

  const deliver = async (sessionId: string, message: AgentMessage) => {
    const state = live(sessionId);
    state.sent.push(message);
    const steering = state.turnId;
    const turnId = steering ?? nextId("turn");
    const deliveryId = nextId("dlv");
    const consumed: Fact = {
      data: { deliveryId, parts: [{ kind: "text", text: message.text }], turnId },
      type: "delivery.consumed",
    };
    const started: Fact = {
      data: { cause: { deliveryId }, follows: null, turnId },
      type: "turn.started",
    };
    await record(sessionId, steering === null ? [started, consumed] : [consumed]);
    for (const facts of script?.(message, turnId) ?? []) {
      await record(sessionId, facts);
    }
    return deliveryId;
  };

  const end = async (sessionId: string) => {
    await record(sessionId, [{ data: { outcome: "completed" }, type: "session.ended" }]);
  };

  return {
    cancel: async (_caller, sessionId) => {
      failing();
      const state = live(sessionId);
      if (state.turnId !== null) {
        state.cancels += 1;
        await record(sessionId, [
          { data: { outcome: "cancelled", turnId: state.turnId }, type: "turn.settled" },
        ]);
      }
    },

    compact: async (_caller, sessionId) => {
      failing();
      const state = live(sessionId);
      if (state.turnId !== null) {
        state.compactionsQueued += 1;
        return;
      }
      for (const step of compactionLines()) {
        await record(sessionId, step);
      }
    },

    createSession: async (caller, message) => {
      failing();
      const operationId = eveOperationId(caller.agentSessionId, caller.eveSessionNumber);
      const made = byOperation.get(operationId);
      if (made !== undefined) {
        return made;
      }
      const sessionId = nextId("sess");
      sessions.set(sessionId, {
        caller,
        cancels: 0,
        compactionsQueued: 0,
        ended: false,
        events: [],
        followers: new Set(),
        lines: 0,
        sent: [],
        turnId: null,
      });
      await record(sessionId, [{ data: {}, type: "session.started" }]);
      const created = { deliveryId: await deliver(sessionId, message), sessionId };
      byOperation.set(operationId, created);
      return created;
    },

    end: async (_caller, sessionId) => {
      failing();
      const state = sessions.get(sessionId);
      if (!state || state.ended) {
        return "gone";
      }
      await end(sessionId);
      return "ended";
    },

    expire: end,

    failNext: (next) => {
      failure = next;
    },

    onFact: (next) => {
      hook = next;
    },

    progress: (sessionId, progress) => {
      const state = live(sessionId);
      const line = state.lines;
      state.lines += 1;
      state.events.push({
        ...progress,
        meta: { at: new Date().toISOString(), position: { index: 0, line } },
      });
      wake(state);
    },

    record,

    respond: (next) => {
      script = next;
    },

    send: async (_caller, sessionId, message) => {
      failing();
      return await deliver(sessionId, message);
    },

    session: (sessionId) => {
      const state = stateOf(sessionId);
      return {
        caller: state.caller,
        cancels: state.cancels,
        ended: state.ended,
        events: [...state.events],
        sent: [...state.sent],
      };
    },

    sessionFor: (agentSessionId, eveSessionNumber) =>
      byOperation.get(eveOperationId(agentSessionId, eveSessionNumber))?.sessionId,

    stream: (_caller, sessionId, { signal, startIndex = 0 } = {}) => ({
      [Symbol.asyncIterator]: async function* events() {
        failing();
        const state = stateOf(sessionId);
        const first = startIndex < 0 ? Math.max(0, state.lines + startIndex) : startIndex;
        let next = state.events.findIndex((event) => event.meta.position.line >= first);
        next = next === -1 ? state.events.length : next;
        let arrived = Promise.withResolvers<null>();
        const follower: Follower = { wake: () => arrived.resolve(null) };
        const stop = () => follower.wake();
        state.followers.add(follower);
        signal?.addEventListener("abort", stop, { once: true });
        try {
          for (;;) {
            const event = state.events[next];
            if (event !== undefined) {
              next += 1;
              yield event;
            } else if (state.ended || signal?.aborted) {
              return;
            } else {
              await arrived.promise;
              arrived = Promise.withResolvers<null>();
            }
          }
        } finally {
          state.followers.delete(follower);
          signal?.removeEventListener("abort", stop);
        }
      },
    }),
  };
};
