import type { Failure } from "@repo/contract/failure";
import type {
  ThreadEvent,
  ThreadStopReason,
  ThreadToolRunner,
} from "@repo/contract/thread/thread-event-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";

/** Where a call stands. All but running are final: no later event moves them. */
type ToolCallStep =
  | { kind: "running" }
  | { kind: "done"; result: string }
  | { kind: "failed"; result: string }
  | { kind: "stopped" }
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
      role: "agent" | "user";
      /** The agent's message is still being written; the message replaces it. */
      streaming: boolean;
      text: string;
    }
  | { call: ToolCall; id: string; kind: "tool" };

/** `stopping` from a person's Stop until the turn settles, or back to `running` if it was refused. */
type Turn =
  | { kind: "unknown" }
  | { kind: "running" }
  | { kind: "stopping" }
  | { kind: "idle"; stopReason: ThreadStopReason };

/** `opening` until the history is replayed; `ended` once the server refused it. */
type Stream =
  | { kind: "opening" }
  | { kind: "live" }
  | { kind: "reconnecting" }
  | { failure: Failure; kind: "ended" };

/**
 * A message the person sent that the stream hasn't shown yet. `key` is the panel's own name for
 * it; the server names the message when it takes it, and the stream shows it under that id, before
 * or after the send answers. Words never match one to the other: the same ones are sent twice.
 * So a person's message the stream shows while a send is still on its way waits (`held`) for that
 * send's answer, which says whether it is that message: an answered send never shows twice. (One
 * whose answer was lost has no id to match: its message shows beside the failed send.)
 */
export type Outgoing =
  | { context: JsonObject; key: string; kind: "sending"; text: string }
  | { context: JsonObject; key: string; kind: "accepted"; messageId: string; text: string }
  | { context: JsonObject; key: string; kind: "failed"; message: string; text: string };

export interface ThreadState {
  /** The last failure the platform gave up on; cleared once the agent works again. */
  error: string | null;
  /**
   * The stream's events from a person's message that a send on its way may be, in order: folded
   * once that send is answered.
   */
  held: readonly ThreadEvent[];
  items: readonly ThreadItem[];
  /** In the order sent. */
  outbox: readonly Outgoing[];
  stream: Stream;
  turn: Turn;
}

export const EMPTY_THREAD: ThreadState = {
  error: null,
  held: [],
  items: [],
  outbox: [],
  stream: { kind: "opening" },
  turn: { kind: "unknown" },
};

interface SentInput {
  context?: unknown;
  message: string;
}

let sends = 0;

/**
 * What a send does to the outbox, as the options of its mutation. `onMutate` names the send and
 * answers that key, which the same send's answer or failure is given back: so each finds its own
 * message however many are on their way.
 */
export const sendLifecycle = (dispatch: (action: ThreadAction) => void) => ({
  onError: (error: Error, _sent: SentInput, key: string | undefined) => {
    if (key !== undefined) {
      dispatch({ key, kind: "sendFailed", message: error.message });
    }
  },
  onMutate: ({ context, message }: SentInput) => {
    sends += 1;
    const key = `send-${sends}`;
    const page = jsonObjectSchema.safeParse(context).data ?? {};
    dispatch({ context: page, key, kind: "send", text: message });

    return key;
  },
  onSuccess: ({ messageId }: { messageId: string }, _sent: SentInput, key: string) => {
    dispatch({ key, kind: "sent", messageId });
  },
});

/** A thread's first message as its start answered it, with the page it was written on. */
export interface SentMessage {
  context: JsonObject;
  messageId: string;
  text: string;
}

/** A thread opened right after its start shows that message until its history brings it. */
export const threadStartedWith: (first: SentMessage | null) => ThreadState = (
  first: SentMessage | null,
) =>
  first === null
    ? EMPTY_THREAD
    : {
        ...EMPTY_THREAD,
        outbox: [{ ...first, key: first.messageId, kind: "accepted" }],
      };

export type ThreadAction =
  | ThreadEvent
  | { kind: "caughtUp" }
  | { kind: "streamDropped" }
  | { failure: Failure; kind: "streamEnded" }
  | { kind: "reopen" }
  | { context: JsonObject; key: string; kind: "send"; text: string }
  | { key: string; kind: "sent"; messageId: string }
  | { key: string; kind: "sendFailed"; message: string }
  | { key: string; kind: "discard" }
  | { kind: "giveUpFailed" }
  | { kind: "stopRequested" }
  | { kind: "stopFailed" };

export type ThreadPhase =
  | { kind: "opening" }
  | { failure: Failure; kind: "ended" }
  | { kind: "working"; showing: "reconnecting" | "reply" | "thinking" }
  | { kind: "stopping"; showing: "reconnecting" | "reply" | "thinking" }
  | { kind: "ready" }
  | { kind: "failed"; message: string }
  | { kind: "outOfBudget" };

const replaced = (
  items: readonly ThreadItem[],
  id: string,
  update: (item: ThreadItem) => ThreadItem,
) => items.map((item) => (item.id === id ? update(item) : item));

const withCall: (
  state: ThreadState,
  toolUseId: string,
  update: (call: ToolCall) => ToolCall,
) => ThreadState = (
  state: ThreadState,
  toolUseId: string,
  update: (call: ToolCall) => ToolCall,
) => ({
  ...state,
  items: replaced(state.items, toolUseId, (item) =>
    item.kind === "tool" ? { ...item, call: update(item.call) } : item,
  ),
});

const withStart: (state: ThreadState, messageId: string) => ThreadState = (
  state: ThreadState,
  messageId: string,
) => {
  if (state.items.some((item) => item.id === messageId)) {
    return state;
  }

  const message: ThreadItem = {
    id: messageId,
    kind: "message",
    role: "agent",
    streaming: true,
    text: "",
  };

  return { ...state, items: [...state.items, message] };
};

const withDelta: (
  state: ThreadState,
  arg1: Extract<ThreadEvent, { kind: "textDelta" }>,
) => ThreadState = (
  state: ThreadState,
  { messageId, text }: Extract<ThreadEvent, { kind: "textDelta" }>,
) => {
  const current = state.items.find((item) => item.id === messageId);

  if (current?.kind !== "message" || !current.streaming) {
    return state;
  }

  return {
    ...state,
    items: replaced(state.items, messageId, () => ({
      ...current,
      text: `${current.text}${text}`,
    })),
  };
};

const stepAfter: (
  step: ToolCallStep,
  result: Extract<ThreadEvent, { kind: "toolResult" }>,
) => ToolCallStep = (step: ToolCallStep, result: Extract<ThreadEvent, { kind: "toolResult" }>) => {
  if (step.kind !== "running") {
    return step;
  }

  switch (result.outcome) {
    case "done":
    case "failed": {
      return { kind: result.outcome, result: result.summary };
    }

    case "stopped": {
      return { kind: "stopped" };
    }

    case "held": {
      return { approvalId: result.approvalId, kind: "held" };
    }

    default: {
      const exhaustive: never = result;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const settled = (items: readonly ThreadItem[]) =>
  items.map((item) =>
    item.kind === "message" && item.streaming ? { ...item, streaming: false, text: "" } : item,
  );

const afterDrop: (state: ThreadState, stream: Stream) => ThreadState = (
  state: ThreadState,
  stream: Stream,
) => ({
  ...state,
  held: state.held.filter((event) => event.kind !== "textStart" && event.kind !== "textDelta"),
  items: settled(state.items),
  stream,
});

const UNREAD = "The copilot stopped before it read this.";

const withUnread: (state: ThreadState, messageId: string) => ThreadState = (
  state: ThreadState,
  messageId: string,
) => ({
  ...state,
  outbox: state.outbox.map((outgoing) =>
    outgoing.kind === "accepted" && outgoing.messageId === messageId
      ? { ...outgoing, kind: "failed", message: UNREAD }
      : outgoing,
  ),
});

const withStatus: (
  state: ThreadState,
  event: Extract<ThreadEvent, { kind: "status" }>,
) => ThreadState = (state: ThreadState, event: Extract<ThreadEvent, { kind: "status" }>) => {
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

    default: {
      const exhaustive: never = event;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const withMessage: (
  state: ThreadState,
  event: Extract<ThreadEvent, { kind: "message" }>,
) => ThreadState = (state: ThreadState, event: Extract<ThreadEvent, { kind: "message" }>) => {
  const message: ThreadItem = {
    id: event.id,
    kind: "message",
    role: event.role,
    streaming: false,
    text: event.text,
  };

  const shown = state.items.some((item) => item.id === event.id);

  return {
    ...state,
    items: shown ? replaced(state.items, event.id, () => message) : [...state.items, message],
    outbox: state.outbox.filter(
      (outgoing) => outgoing.kind !== "accepted" || outgoing.messageId !== event.id,
    ),
  };
};

const withToolUse: (
  state: ThreadState,
  event: Extract<ThreadEvent, { kind: "toolUse" }>,
) => ThreadState = (state: ThreadState, event: Extract<ThreadEvent, { kind: "toolUse" }>) => {
  if (state.items.some((item) => item.id === event.id)) {
    return state;
  }

  const call: ToolCall = {
    id: event.id,
    input: event.input,
    name: event.name,
    runner: event.runner,
    step: { kind: "running" },
  };

  return {
    ...state,
    items: [...state.items, { call, id: event.id, kind: "tool" }],
  };
};

const withEvent: (state: ThreadState, event: ThreadEvent) => ThreadState = (
  state: ThreadState,
  event: ThreadEvent,
) => {
  switch (event.kind) {
    case "message": {
      return withMessage(state, event);
    }

    case "messageUnread": {
      return withUnread(state, event.messageId);
    }

    case "textStart": {
      return withStart(state, event.messageId);
    }

    case "textDelta": {
      return withDelta(state, event);
    }

    case "toolUse": {
      return withToolUse(state, event);
    }

    case "toolResult": {
      return withCall(state, event.toolUseId, (call) => ({
        ...call,
        step: stepAfter(call.step, event),
      }));
    }

    case "status": {
      return withStatus(state, event);
    }

    case "error": {
      return event.retrying ? state : { ...state, error: event.message };
    }

    default: {
      const exhaustive: never = event;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const personMessageOf = (event: ThreadEvent) => {
  if (event.kind === "messageUnread") {
    return event.messageId;
  }

  return event.kind === "message" && event.role === "user" ? event.id : null;
};

const mayBeOnItsWay = ({ items, outbox }: ThreadState, event: ThreadEvent) => {
  const messageId = personMessageOf(event);

  return (
    messageId !== null &&
    outbox.some((outgoing) => outgoing.kind === "sending") &&
    !outbox.some((outgoing) => outgoing.kind === "accepted" && outgoing.messageId === messageId) &&
    !items.some((item) => item.id === messageId)
  );
};

const withStreamed: (state: ThreadState, event: ThreadEvent) => ThreadState = (
  state: ThreadState,
  event: ThreadEvent,
) =>
  state.held.length > 0 || mayBeOnItsWay(state, event)
    ? { ...state, held: [...state.held, event] }
    : withEvent(state, event);

const released: (state: ThreadState) => ThreadState = (state: ThreadState) => {
  const [next, ...rest] = state.held;

  return next === undefined || mayBeOnItsWay(state, next)
    ? state
    : released({ ...withEvent(state, next), held: rest });
};

const withAnswer: (
  state: ThreadState,
  key: string,
  answered: (sending: Extract<Outgoing, { kind: "sending" }>) => Outgoing,
) => ThreadState = (
  state: ThreadState,
  key: string,
  answered: (sending: Extract<Outgoing, { kind: "sending" }>) => Outgoing,
) =>
  released({
    ...state,
    outbox: state.outbox.map((outgoing) =>
      outgoing.key === key && outgoing.kind === "sending" ? answered(outgoing) : outgoing,
    ),
  });

export const threadReducer: (state: ThreadState, action: ThreadAction) => ThreadState = (
  state: ThreadState,
  action: ThreadAction,
) => {
  switch (action.kind) {
    case "caughtUp": {
      return { ...state, stream: { kind: "live" } };
    }

    case "streamDropped": {
      return afterDrop(state, {
        kind: state.stream.kind === "opening" ? "opening" : "reconnecting",
      });
    }

    case "streamEnded": {
      return afterDrop(state, { failure: action.failure, kind: "ended" });
    }

    case "reopen": {
      return afterDrop(state, { kind: "opening" });
    }

    case "send": {
      const { context, key, text } = action;

      return {
        ...state,
        outbox: [...state.outbox, { context, key, kind: "sending", text }],
      };
    }

    case "giveUpFailed": {
      return { ...state, outbox: state.outbox.filter((outgoing) => outgoing.kind !== "failed") };
    }

    case "sent": {
      const { key, messageId } = action;

      return withAnswer(state, key, (sending) => ({
        ...sending,
        kind: "accepted",
        messageId,
      }));
    }

    case "sendFailed": {
      const { key, message } = action;

      return withAnswer(state, key, (sending) => ({
        ...sending,
        kind: "failed",
        message,
      }));
    }

    case "discard": {
      const outbox = state.outbox.filter((outgoing) => outgoing.key !== action.key);

      return released({ ...state, outbox });
    }

    case "stopRequested": {
      return state.turn.kind === "running" ? { ...state, turn: { kind: "stopping" } } : state;
    }

    case "stopFailed": {
      return state.turn.kind === "stopping" ? { ...state, turn: { kind: "running" } } : state;
    }

    default: {
      return withStreamed(state, action);
    }
  }
};

const STOPPED = {
  other: "The copilot stopped. Send a message to go on.",
  retriesExhausted: "The copilot gave up after several tries. Send a message to try again.",
} as const;

/** A message with nothing to read yet (just started, or a stub) shows nothing. */
export const hasText = (item: Extract<ThreadItem, { kind: "message" }>) =>
  item.text.trim().length > 0;

const showingWhileWorking = ({ items, stream }: ThreadState) => {
  const last = items.at(-1);

  if (last?.kind === "message" && last.streaming && hasText(last)) {
    return "reply";
  }

  return stream.kind === "reconnecting" ? "reconnecting" : "thinking";
};

/**
 * An ended or opening stream wins, then the turn. A thread that spent its budget takes no message,
 * however its last turn settled.
 */
export const threadPhase: (state: ThreadState, spent: boolean) => ThreadPhase = (
  state: ThreadState,
  spent: boolean,
) => {
  const { error, stream, turn } = state;

  if (stream.kind === "ended") {
    return { failure: stream.failure, kind: "ended" };
  }

  if (stream.kind === "opening") {
    return { kind: "opening" };
  }

  if (spent && (turn.kind === "unknown" || turn.kind === "idle")) {
    return { kind: "outOfBudget" };
  }

  switch (turn.kind) {
    case "unknown": {
      return { kind: "ready" };
    }

    case "running": {
      return { kind: "working", showing: showingWhileWorking(state) };
    }

    case "stopping": {
      return { kind: "stopping", showing: showingWhileWorking(state) };
    }

    case "idle": {
      switch (turn.stopReason) {
        case "budgetReached": {
          return { kind: "outOfBudget" };
        }

        case "endTurn": {
          return error === null ? { kind: "ready" } : { kind: "failed", message: error };
        }

        case "retriesExhausted":
        case "other": {
          return {
            kind: "failed",
            message: error ?? STOPPED[turn.stopReason],
          };
        }

        default: {
          const exhaustive: never = turn.stopReason;
          throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
        }
      }
    }

    default: {
      const exhaustive: never = turn;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};
