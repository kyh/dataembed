import type {
  ThreadEvent,
  ThreadStopReason,
  ThreadToolRunner,
} from "@repo/contract/agent/thread-event-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";

// The copilot panel's one view machine: the relay's events, its connection and the person's own
// send fold into one state, and `threadPhase` alone decides what that state means for the panel
// (which of ended, lost, opening and the turn wins). Folding an event again changes nothing, since
// a reconnect may resend some, and the agent's message replaces the text its deltas built.

/** Where a call stands. Denied, done, failed and held are final: no later event moves them. */
export type ToolCallStep =
  /** A sandbox or web tool the agent's policy asks the person about. */
  | { kind: "asking" }
  | { kind: "running" }
  | { kind: "denied" }
  | { kind: "done"; result: string }
  | { kind: "failed"; result: string }
  /** Didn't run: it can't be undone, so it waits for an owner or admin. */
  | { approvalId: string; kind: "held" };

export interface ToolCall {
  id: string;
  input: JsonObject;
  name: string;
  runner: ThreadToolRunner;
  step: ToolCallStep;
}

export type ThreadItem =
  | {
      id: string;
      kind: "message";
      role: "agent" | "person";
      /** The agent's message as it is written, block by block; the message replaces them. */
      streaming: readonly string[] | null;
      text: string;
    }
  | { call: ToolCall; id: string; kind: "tool" };

/** Ended is terminal: no later status moves it. */
export type Turn =
  | { kind: "unknown" }
  | { kind: "running" }
  | { kind: "idle"; stopReason: ThreadStopReason }
  | { kind: "ended" };

/** `opening` until the history is replayed; `lost` once the browser stopped trying. */
export type Stream = "opening" | "live" | "reconnecting" | "lost";

/** The person's message until the stream echoes it, which may come before or after the send. */
export type Outbox =
  | { kind: "empty" }
  | { kind: "sending"; text: string }
  | { kind: "failed"; message: string; text: string };

export interface ThreadState {
  /** The last failure the platform gave up on; cleared once the agent works again. */
  error: string | null;
  items: readonly ThreadItem[];
  outbox: Outbox;
  stream: Stream;
  turn: Turn;
}

const EMPTY_OUTBOX: Outbox = { kind: "empty" };

export const EMPTY_THREAD: ThreadState = {
  error: null,
  items: [],
  outbox: EMPTY_OUTBOX,
  stream: "opening",
  turn: { kind: "unknown" },
};

export type ThreadAction =
  | ThreadEvent
  /** The history is replayed: what follows happens live. */
  | { kind: "caughtUp" }
  | { kind: "streamError"; retrying: boolean }
  | { kind: "reopen" }
  | { kind: "send"; text: string }
  | { kind: "sendFailed"; message: string };

export type ThreadPhase =
  | { kind: "opening" }
  | { kind: "lost" }
  | { kind: "working"; showing: "reconnecting" | "reply" | "thinking" }
  | { kind: "waitingForPerson" }
  | { kind: "ready" }
  | { kind: "failed"; message: string }
  | { error: string | null; kind: "ended" }
  | { kind: "outOfBudget" };

const replaced = (
  items: readonly ThreadItem[],
  id: string,
  update: (item: ThreadItem) => ThreadItem,
) => items.map((item) => (item.id === id ? update(item) : item));

const withCall = (
  state: ThreadState,
  toolUseId: string,
  update: (call: ToolCall) => ToolCall,
): ThreadState => ({
  ...state,
  items: replaced(state.items, toolUseId, (item) =>
    item.kind === "tool" ? { ...item, call: update(item.call) } : item,
  ),
});

const withDelta = (
  state: ThreadState,
  { index, messageId, text }: Extract<ThreadEvent, { kind: "textDelta" }>,
): ThreadState => {
  const current = state.items.find((item) => item.id === messageId);
  if (current && (current.kind !== "message" || current.streaming === null)) {
    return state;
  }
  const blocks = [...(current?.streaming ?? [])];
  blocks[index] = `${blocks[index] ?? ""}${text}`;
  const streaming = Array.from(blocks, (block) => block ?? "");
  const message: ThreadItem = {
    id: messageId,
    kind: "message",
    role: "agent",
    streaming,
    text: streaming.join(""),
  };
  return {
    ...state,
    items: current ? replaced(state.items, messageId, () => message) : [...state.items, message],
  };
};

type StepEvent = Extract<
  ThreadEvent,
  { kind: "approvalPending" | "toolConfirmation" | "toolResult" }
>;

const stepAfter = (step: ToolCallStep, event: StepEvent): ToolCallStep => {
  if (step.kind !== "asking" && step.kind !== "running") {
    return step;
  }
  switch (event.kind) {
    case "toolConfirmation": {
      if (step.kind === "running") {
        return step;
      }
      return event.result === "allow" ? { kind: "running" } : { kind: "denied" };
    }
    case "toolResult": {
      return { kind: event.isError ? "failed" : "done", result: event.summary };
    }
    case "approvalPending": {
      return { approvalId: event.approvalId, kind: "held" };
    }
    default: {
      throw event satisfies never;
    }
  }
};

/**
 * A reply still streaming when the stream drops or the turn stops waits, blank, for its message.
 * A reconnect replays no delta, so the live ones after the drop would start the reply mid-text:
 * a stub that no longer streams takes none of them.
 */
const settled = (items: readonly ThreadItem[]) =>
  items.map((item) =>
    item.kind === "message" && item.streaming !== null
      ? { ...item, streaming: null, text: "" }
      : item,
  );

const withStatus = (
  state: ThreadState,
  event: Extract<ThreadEvent, { kind: "status" }>,
): ThreadState => {
  if (state.turn.kind === "ended") {
    return state;
  }
  switch (event.status) {
    case "running": {
      return { ...state, error: null, turn: { kind: "running" } };
    }
    case "idle": {
      return {
        ...state,
        items: settled(state.items),
        turn: { kind: "idle", stopReason: event.stopReason },
      };
    }
    case "ended": {
      return { ...state, items: settled(state.items), turn: { kind: "ended" } };
    }
    default: {
      throw event satisfies never;
    }
  }
};

const withMessage = (
  state: ThreadState,
  event: Extract<ThreadEvent, { kind: "message" }>,
): ThreadState => {
  const message: ThreadItem = {
    id: event.id,
    kind: "message",
    role: event.role,
    streaming: null,
    text: event.text,
  };
  if (state.items.some((item) => item.id === event.id)) {
    return { ...state, items: replaced(state.items, event.id, () => message) };
  }
  const echoed =
    event.role === "person" && state.outbox.kind !== "empty" && state.outbox.text === event.text;
  return {
    ...state,
    items: [...state.items, message],
    outbox: echoed ? EMPTY_OUTBOX : state.outbox,
  };
};

export const threadReducer = (state: ThreadState, action: ThreadAction): ThreadState => {
  switch (action.kind) {
    case "message": {
      return withMessage(state, action);
    }
    case "textDelta": {
      return withDelta(state, action);
    }
    case "toolUse": {
      if (state.items.some((item) => item.id === action.id)) {
        return state;
      }
      const call: ToolCall = {
        id: action.id,
        input: action.input,
        name: action.name,
        runner: action.runner,
        step: { kind: action.awaitingConfirmation ? "asking" : "running" },
      };
      return { ...state, items: [...state.items, { call, id: action.id, kind: "tool" }] };
    }
    case "toolResult":
    case "approvalPending":
    case "toolConfirmation": {
      return withCall(state, action.toolUseId, (call) => ({
        ...call,
        step: stepAfter(call.step, action),
      }));
    }
    case "status": {
      return withStatus(state, action);
    }
    case "error": {
      return action.retrying ? state : { ...state, error: action.message };
    }
    case "caughtUp": {
      return { ...state, stream: "live" };
    }
    case "streamError": {
      const retrying = state.stream === "opening" ? "opening" : "reconnecting";
      return { ...state, items: settled(state.items), stream: action.retrying ? retrying : "lost" };
    }
    case "reopen": {
      return { ...state, items: settled(state.items), stream: "opening" };
    }
    case "send": {
      return { ...state, outbox: { kind: "sending", text: action.text } };
    }
    case "sendFailed": {
      return state.outbox.kind === "sending"
        ? { ...state, outbox: { kind: "failed", message: action.message, text: state.outbox.text } }
        : state;
    }
    default: {
      throw action satisfies never;
    }
  }
};

const STOPPED = {
  other: "The copilot stopped. Send a message to go on.",
  refusal: "The copilot declined to go on. Send a message to try something else.",
  retriesExhausted: "The copilot gave up after several tries. Send a message to try again.",
} as const;

const showingWhileWorking = ({ items, stream }: ThreadState) => {
  const last = items.at(-1);
  if (last?.kind === "message" && last.streaming !== null) {
    return "reply";
  }
  return stream === "reconnecting" ? "reconnecting" : "thinking";
};

const asksPerson = ({ items }: ThreadState) =>
  items.some((item) => item.kind === "tool" && item.call.step.kind === "asking");

/** Ended wins, then a lost or opening stream, then the turn. */
export const threadPhase = (state: ThreadState): ThreadPhase => {
  const { error, stream, turn } = state;
  if (turn.kind === "ended") {
    return { error, kind: "ended" };
  }
  if (stream === "lost" || stream === "opening") {
    return { kind: stream };
  }
  switch (turn.kind) {
    case "unknown": {
      return { kind: "ready" };
    }
    case "running": {
      return { kind: "working", showing: showingWhileWorking(state) };
    }
    case "idle": {
      switch (turn.stopReason) {
        case "requiresAction": {
          return asksPerson(state)
            ? { kind: "waitingForPerson" }
            : { kind: "working", showing: showingWhileWorking(state) };
        }
        case "budgetReached": {
          return { kind: "outOfBudget" };
        }
        case "endTurn": {
          return error === null ? { kind: "ready" } : { kind: "failed", message: error };
        }
        case "retriesExhausted":
        case "refusal":
        case "other": {
          return { kind: "failed", message: error ?? STOPPED[turn.stopReason] };
        }
        default: {
          throw turn.stopReason satisfies never;
        }
      }
    }
    default: {
      throw turn satisfies never;
    }
  }
};
