import type {
  ThreadEvent,
  ThreadStopReason,
  ThreadToolRunner,
} from "@repo/contract/agent/thread-event-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";

// The copilot panel's one view machine: the relay's events, its connection and the person's own
// sends fold into one state, and `threadPhase` alone decides what that state means for the panel
// (which of lost, opening and the turn wins). Folding an event again changes nothing, since
// a reconnect may resend some, and the agent's message replaces the text its deltas built. A reply
// streams only from a start seen on this connection: a reconnect replays no delta, so a reply begun
// before it would show from its middle, and waits for its message instead.

/** Where a call stands. All but running are final: no later event moves them. */
type ToolCallStep =
  | { kind: "running" }
  | { kind: "done"; result: string }
  | { kind: "failed"; result: string }
  /** Its turn stopped before it finished, or the model was asked again: neither done nor failed. */
  | { kind: "stopped" }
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
      /** The agent's message as it is written; the message replaces it. */
      streaming: string | null;
      text: string;
    }
  | { call: ToolCall; id: string; kind: "tool" };

type Turn =
  | { kind: "unknown" }
  | { kind: "running" }
  | { kind: "idle"; stopReason: ThreadStopReason };

/** `opening` until the history is replayed; `lost` once the browser stopped trying. */
type Stream = "opening" | "live" | "reconnecting" | "lost";

/**
 * A message the person sent that the stream hasn't shown yet. `key` is the panel's own name for
 * it; the server names the message when it takes it, and the stream shows it under that id, before
 * or after the send answers. Words never match one to the other: the same ones are sent twice.
 * So a person's message the stream shows while a send is still on its way waits (`held`) for that
 * send's answer, which says whether it is that message: an answered send never shows twice. (One
 * whose answer was lost has no id to match: its message shows beside the failed send.)
 */
export type Outgoing =
  /** On its way; `context` is the page it was written on, kept for sending it again. */
  | { context: JsonObject; key: string; kind: "sending"; text: string }
  /**
   * Taken as message `messageId`: it leaves once the stream shows that message, or fails once the
   * stream says the agent never read it.
   */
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
  stream: "opening",
  turn: { kind: "unknown" },
};

/** What `agent.sendMessage` takes of a message, as its input schema types it. */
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
export const threadStartedWith = (first: SentMessage | null): ThreadState =>
  first === null
    ? EMPTY_THREAD
    : { ...EMPTY_THREAD, outbox: [{ ...first, key: first.messageId, kind: "accepted" }] };

export type ThreadAction =
  | ThreadEvent
  /** The history is replayed: what follows happens live. */
  | { kind: "caughtUp" }
  | { kind: "streamError"; retrying: boolean }
  | { kind: "reopen" }
  | { context: JsonObject; key: string; kind: "send"; text: string }
  /** The server took it as message `messageId`. */
  | { key: string; kind: "sent"; messageId: string }
  | { key: string; kind: "sendFailed"; message: string }
  /** A failed message leaves the outbox: it is sent anew, under another key. */
  | { key: string; kind: "discard" }
  /** The person wrote another message: the failed ones would stay under all that follows. */
  | { kind: "giveUpFailed" };

export type ThreadPhase =
  | { kind: "opening" }
  | { kind: "lost" }
  | { kind: "working"; showing: "reconnecting" | "reply" | "thinking" }
  | { kind: "ready" }
  | { kind: "failed"; message: string }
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

/** A message already shown, streaming or settled, isn't started again. */
const withStart = (state: ThreadState, messageId: string): ThreadState => {
  if (state.items.some((item) => item.id === messageId)) {
    return state;
  }
  const message: ThreadItem = {
    id: messageId,
    kind: "message",
    role: "agent",
    streaming: "",
    text: "",
  };
  return { ...state, items: [...state.items, message] };
};

const withDelta = (
  state: ThreadState,
  { messageId, text }: Extract<ThreadEvent, { kind: "textDelta" }>,
): ThreadState => {
  const current = state.items.find((item) => item.id === messageId);
  if (current?.kind !== "message" || current.streaming === null) {
    return state;
  }
  const streaming = `${current.streaming}${text}`;
  return {
    ...state,
    items: replaced(state.items, messageId, () => ({ ...current, streaming, text: streaming })),
  };
};

const stepAfter = (
  step: ToolCallStep,
  result: Extract<ThreadEvent, { kind: "toolResult" }>,
): ToolCallStep => {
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
      throw result satisfies never;
    }
  }
};

/**
 * A reply still streaming when the stream drops or the turn stops waits, blank, for its message.
 * The stub takes no later start or delta, so it never shows the reply from its middle.
 */
const settled = (items: readonly ThreadItem[]) =>
  items.map((item) =>
    item.kind === "message" && item.streaming !== null
      ? { ...item, streaming: null, text: "" }
      : item,
  );

/**
 * The stream dropped: the replies it was streaming wait for their messages, and so do the ones
 * whose text is still held. A reconnect replays no delta, so held text would fold as a reply cut
 * short. The recorded events held with it stay: a reconnect resends none of them, and folding one
 * a reopened stream replays changes nothing.
 */
const afterDrop = (state: ThreadState, stream: Stream): ThreadState => ({
  ...state,
  held: state.held.filter((event) => event.kind !== "textStart" && event.kind !== "textDelta"),
  items: settled(state.items),
  stream,
});

const UNREAD = "The copilot stopped before it read this.";

/** The message is the person's to send again; one already shown, or not this panel's, is left. */
const withUnread = (state: ThreadState, messageId: string): ThreadState => ({
  ...state,
  outbox: state.outbox.map((outgoing) =>
    outgoing.kind === "accepted" && outgoing.messageId === messageId
      ? { ...outgoing, kind: "failed", message: UNREAD }
      : outgoing,
  ),
});

const withStatus = (
  state: ThreadState,
  event: Extract<ThreadEvent, { kind: "status" }>,
): ThreadState => {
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
  const shown = state.items.some((item) => item.id === event.id);
  return {
    ...state,
    items: shown ? replaced(state.items, event.id, () => message) : [...state.items, message],
    outbox: state.outbox.filter(
      (outgoing) => outgoing.kind !== "accepted" || outgoing.messageId !== event.id,
    ),
  };
};

const withToolUse = (
  state: ThreadState,
  event: Extract<ThreadEvent, { kind: "toolUse" }>,
): ThreadState => {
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
  return { ...state, items: [...state.items, { call, id: event.id, kind: "tool" }] };
};

const withEvent = (state: ThreadState, event: ThreadEvent): ThreadState => {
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
      throw event satisfies never;
    }
  }
};

/** The person's message an event is about: one the stream shows, or one the agent never read. */
const personMessageOf = (event: ThreadEvent) => {
  if (event.kind === "messageUnread") {
    return event.messageId;
  }
  return event.kind === "message" && event.role === "person" ? event.id : null;
};

/** Whether only a send's answer can tell if `event` is about that send's message. */
const mayBeOnItsWay = ({ items, outbox }: ThreadState, event: ThreadEvent) => {
  const messageId = personMessageOf(event);
  return (
    messageId !== null &&
    outbox.some((outgoing) => outgoing.kind === "sending") &&
    !outbox.some((outgoing) => outgoing.kind === "accepted" && outgoing.messageId === messageId) &&
    !items.some((item) => item.id === messageId)
  );
};

/** Events keep their order, so one behind a held message waits too. */
const withStreamed = (state: ThreadState, event: ThreadEvent): ThreadState =>
  state.held.length > 0 || mayBeOnItsWay(state, event)
    ? { ...state, held: [...state.held, event] }
    : withEvent(state, event);

/** What waited folds, up to the next message another send still on its way may be. */
const released = (state: ThreadState): ThreadState => {
  const [next, ...rest] = state.held;
  return next === undefined || mayBeOnItsWay(state, next)
    ? state
    : released({ ...withEvent(state, next), held: rest });
};

/** Its send answered or failed: the outbox says so, and what waited on the answer goes on. */
const withAnswer = (
  state: ThreadState,
  key: string,
  answered: (sending: Extract<Outgoing, { kind: "sending" }>) => Outgoing,
): ThreadState =>
  released({
    ...state,
    outbox: state.outbox.map((outgoing) =>
      outgoing.key === key && outgoing.kind === "sending" ? answered(outgoing) : outgoing,
    ),
  });

export const threadReducer = (state: ThreadState, action: ThreadAction): ThreadState => {
  switch (action.kind) {
    case "caughtUp": {
      return { ...state, stream: "live" };
    }
    case "streamError": {
      const retrying = state.stream === "opening" ? "opening" : "reconnecting";
      return afterDrop(state, action.retrying ? retrying : "lost");
    }
    case "reopen": {
      return afterDrop(state, "opening");
    }
    case "send": {
      const { context, key, text } = action;
      return { ...state, outbox: [...state.outbox, { context, key, kind: "sending", text }] };
    }
    case "giveUpFailed": {
      return { ...state, outbox: state.outbox.filter((outgoing) => outgoing.kind !== "failed") };
    }
    case "sent": {
      const { key, messageId } = action;
      return withAnswer(state, key, (sending) => ({ ...sending, kind: "accepted", messageId }));
    }
    case "sendFailed": {
      const { key, message } = action;
      return withAnswer(state, key, (sending) => ({ ...sending, kind: "failed", message }));
    }
    case "discard": {
      const outbox = state.outbox.filter((outgoing) => outgoing.key !== action.key);
      return released({ ...state, outbox });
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
  if (last?.kind === "message" && last.streaming !== null && hasText(last)) {
    return "reply";
  }
  return stream === "reconnecting" ? "reconnecting" : "thinking";
};

/** A lost or opening stream wins, then the turn. */
export const threadPhase = (state: ThreadState): ThreadPhase => {
  const { error, stream, turn } = state;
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
        case "budgetReached": {
          return { kind: "outOfBudget" };
        }
        case "endTurn": {
          return error === null ? { kind: "ready" } : { kind: "failed", message: error };
        }
        case "retriesExhausted":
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
