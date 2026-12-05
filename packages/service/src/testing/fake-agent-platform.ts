import { randomBytes } from "node:crypto";

import { runInOrder } from "@repo/contract/run-in-order";
import type { Fact, Progress } from "eve/events";

import type { EvePrincipal } from "../agent/eve-admission.ts";
import { eveOperationId } from "../agent/eve-token.ts";
import type {
  AgentCaller,
  AgentMessage,
  AgentPlatform,
  EveSessionCreated,
  EveStreamEvent,
} from "../agent/platform.ts";
import { AgentPlatformError } from "../agent/platform.ts";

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
  events: readonly EveStreamEvent[];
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
  /** The agent sessions whose job end was announced, in order. */
  jobsEnded: () => readonly string[];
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
  compactionsQueued: number;
  ended: boolean;
  events: EveStreamEvent[];
  followers: Set<Follower>;
  lines: number;
  sent: AgentMessage[];
  turnId: string | null;
}

/** The caller as eve hands it to a hook or tool, once the channel admitted its token. */
export const eveAuthOf = (caller: AgentCaller) =>
  ({
    attributes: {
      agentSessionId: caller.agentSessionId,
      eveSessionNumber: String(caller.eveSessionNumber),
      workspaceId: caller.workspaceId,
    },
    authenticator: "dataembed",
    issuer: "dataembed",
    principalId: caller.userId,
    principalType: "user",
    subject: caller.userId,
  }) satisfies EvePrincipal;

/** An agent message and the turn's settle: what a turn that answers in words records. */
export const replyLines = (text: string, turnId: string) =>
  [
    [
      {
        data: { kind: "text", partId: `part_${turnId}`, phase: "reply", value: text },
        scope: { turnId },
        type: "content.completed",
      },
    ],
    [{ data: { outcome: "completed", turnId }, type: "turn.settled" }],
  ] satisfies readonly (readonly Fact[])[];

export const createFakeAgentPlatform = () => {
  const sessions = new Map<string, SessionState>();
  const byOperation = new Map<string, EveSessionCreated>();
  let hook: FakeAgentHook | null = null;
  let script: FakeAgentScript | null = null;
  let failure: AgentPlatformError["failure"] | null = null;
  const announced: string[] = [];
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

  const compactionLines = () => {
    const changeId = nextId("chg");
    const cause = { deliveryId: nextId("dlv") };

    return [
      [{ data: { cause, changeId, kind: "compaction" }, type: "context.started" }],
      [{ data: { changeId, kind: "compaction", outcome: "completed" }, type: "context.settled" }],
    ] satisfies readonly (readonly Fact[])[];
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

    await runInOrder(facts.entries(), async ([index, event]) => {
      await hook?.({
        auth: eveAuthOf(state.caller),
        eveSessionId: sessionId,
        event,
        position: { index, line },
      });
    });

    const compact = async () => {
      if (state.turnId !== null || state.compactionsQueued === 0) {
        return;
      }

      state.compactionsQueued -= 1;

      await runInOrder(compactionLines(), async (step) => {
        await record(sessionId, step);
      });
      await compact();
    };

    await compact();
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

    await runInOrder(script?.(message, turnId) ?? [], async (facts) => {
      await record(sessionId, facts);
    });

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

      await runInOrder(compactionLines(), async (step) => {
        await record(sessionId, step);
      });
    },

    createEveSession: async (caller, message) => {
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
      const created = { deliveryId: await deliver(sessionId, message), eveSessionId: sessionId };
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
    jobEnded: async (caller) => {
      announced.push(caller.agentSessionId);
      await Promise.resolve();
    },
    jobsEnded: () => [...announced],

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
      byOperation.get(eveOperationId(agentSessionId, eveSessionNumber))?.eveSessionId,

    snapshot: async (_caller, sessionId) => {
      failing();

      return await Promise.resolve([...stateOf(sessionId).events]);
    },

    stream: (_caller, sessionId, { signal, startIndex = 0 } = {}) => ({
      [Symbol.asyncIterator]: async function* events() {
        failing();
        const state = stateOf(sessionId);
        const first = startIndex < 0 ? Math.max(0, state.lines + startIndex) : startIndex;
        let next = state.events.findIndex((event) => event.meta.position.line >= first);
        next = next === -1 ? state.events.length : next;
        let arrived = Promise.withResolvers<null>();

        const follower: Follower = {
          wake: () => {
            arrived.resolve(null);
          },
        };

        const stop = () => {
          follower.wake();
        };

        state.followers.add(follower);
        signal?.addEventListener("abort", stop, { once: true });

        const nextEvent: () => Promise<(typeof state.events)[number] | null> = async () => {
          const event = state.events[next];

          if (event !== undefined) {
            next += 1;

            return event;
          }

          if (state.ended || signal?.aborted === true) {
            return null;
          }

          await arrived.promise;
          arrived = Promise.withResolvers<null>();

          return await nextEvent();
        };

        try {
          yield* {
            [Symbol.asyncIterator]: () => ({
              next: async () => {
                const event = await nextEvent();

                return event === null
                  ? { done: true as const, value: undefined }
                  : { done: false as const, value: event };
              },
            }),
          };
        } finally {
          state.followers.delete(follower);
          signal?.removeEventListener("abort", stop);
        }
      },
    }),
  } satisfies FakeAgentPlatform;
};
