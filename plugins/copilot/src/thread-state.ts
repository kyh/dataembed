import type {
  ThreadEvent,
  ThreadStopReason,
  ThreadToolRunner,
} from "@repo/contract/agent/thread-event-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";

/**
 * A thread as the panel shows it, folded from its events (`ThreadEvent`) in the order the relay
 * sends them. Folding an event again changes nothing (a reconnect may resend some), and the
 * agent's message replaces the text its deltas built.
 */

/** Where a tool call stands. */
export type ToolCallState =
  /** Paused for the person to allow or deny it. */
  | "awaitingConfirmation"
  /** Didn't run: it can't be undone, so it waits for an owner or admin (`approvalId`). */
  | "awaitingApproval"
  | "denied"
  | "done"
  | "failed"
  | "running";

export interface ToolCall {
  approvalId: string | null;
  id: string;
  input: JsonObject;
  name: string;
  /** What it answered, cut to a summary; null until it does. */
  result: string | null;
  runner: ThreadToolRunner;
  state: ToolCallState;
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
  /** Why it stopped, while idle. */
  stopReason: ThreadStopReason | null;
}

export const EMPTY_THREAD: ThreadState = {
  error: null,
  items: [],
  status: "unknown",
  stopReason: null,
};

/** What changes the panel's view of a thread: an event, or the stream reconnecting. */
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

const toolState = (event: Extract<ThreadEvent, { kind: "toolUse" }>): ToolCallState =>
  event.awaitingConfirmation ? "awaitingConfirmation" : "running";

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
        approvalId: null,
        id: action.id,
        input: action.input,
        name: action.name,
        result: null,
        runner: action.runner,
        state: toolState(action),
      };
      return { ...state, items: [...state.items, { call, id: action.id, kind: "tool" }] };
    }
    case "toolResult": {
      return withCall(state, action.toolUseId, (call) => ({
        ...call,
        result: action.summary,
        state: action.isError ? "failed" : "done",
      }));
    }
    case "approvalPending": {
      return withCall(state, action.toolUseId, (call) => ({
        ...call,
        approvalId: action.approvalId,
        state: "awaitingApproval",
      }));
    }
    case "toolConfirmation": {
      return withCall(state, action.toolUseId, (call) =>
        call.state === "awaitingConfirmation"
          ? { ...call, state: action.result === "allow" ? "running" : "denied" }
          : call,
      );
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
