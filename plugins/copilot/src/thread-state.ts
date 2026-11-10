import type {
  ThreadEvent,
  ThreadStopReason,
  ThreadToolRunner,
} from "@repo/contract/agent/thread-event-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";

// Folding an event again changes nothing, since a reconnect may resend some, and the agent's
// message replaces the text its deltas built.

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

export interface ThreadState {
  /** The last failure the platform gave up on; cleared once the agent works again. */
  error: string | null;
  items: readonly ThreadItem[];
  status: "ended" | "idle" | "running" | "unknown";
  stopReason: ThreadStopReason | null;
}

export const EMPTY_THREAD: ThreadState = {
  error: null,
  items: [],
  status: "unknown",
  stopReason: null,
};

export type ThreadAction = ThreadEvent | { kind: "reconnecting" };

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

export const threadReducer = (state: ThreadState, action: ThreadAction): ThreadState => {
  switch (action.kind) {
    case "message": {
      const message: ThreadItem = {
        id: action.id,
        kind: "message",
        role: action.role,
        streaming: null,
        text: action.text,
      };
      return state.items.some((item) => item.id === action.id)
        ? { ...state, items: replaced(state.items, action.id, () => message) }
        : { ...state, items: [...state.items, message] };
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
      return {
        ...state,
        error: action.status === "running" ? null : state.error,
        status: action.status,
        stopReason: action.stopReason,
      };
    }
    case "error": {
      return action.retrying ? state : { ...state, error: action.message };
    }
    case "reconnecting": {
      // Deltas sent while it was away are lost: the message itself will come instead.
      return {
        ...state,
        items: state.items.filter((item) => item.kind !== "message" || item.streaming === null),
      };
    }
    default: {
      throw action satisfies never;
    }
  }
};
