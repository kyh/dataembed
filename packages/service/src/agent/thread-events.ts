// What eve records, as the copilot panel shows it. A thread outlives its eve sessions, so ids carry
// the session's number: eve's own part and call ids repeat across sessions. A recorded event's
// place (`ThreadPosition`) is the relay's `Last-Event-ID` and the archive's key (`thread-archive.ts`).
import { agentToolNamed, maskWriteOnly } from "@repo/contract/agent-catalog";
import type {
  ThreadEvent,
  ThreadStopReason,
  ThreadToolRunner,
} from "@repo/contract/agent/thread-event-schema";
import { isJsonObject, jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { truncate } from "@repo/contract/text";
import type {
  CallSettled,
  DeliveryOutcome,
  Fact,
  JsonValue,
  Progress,
  TurnSettled,
} from "eve/events";
import { z } from "zod";

import { agentCallOutcomeSchema } from "../agent-tools/call-outcome";

/** A tool result as the panel shows it; the agent read it whole. */
const MAX_SUMMARY_CHARS = 2000;

/** The eve tools that run in the session's sandbox (`apps/web/agent/sandbox.ts`). */
const SANDBOX_TOOLS = new Set(["bash", "edit_file", "read_file", "write_file"]);

/** The hook that cancels a turn at the session's budget (`apps/web/agent/hooks/budget.ts`). */
export const BUDGET_HOOK = "budget";

/** Where eve recorded an event: the thread's eve session (by number), its line, its index there. */
export interface ThreadPosition {
  index: number;
  line: number;
  session: number;
}

export const cursorOf = ({ index, line, session }: ThreadPosition) => `${session}.${line}.${index}`;

/** One of eve's own ids (a delivery, a part, a call) as the thread's events carry it. */
export const threadEntityId = (session: number, eveId: string) => `${session}:${eveId}`;

const CURSOR = /^(?<session>\d{1,9})\.(?<line>\d{1,9})\.(?<index>\d{1,9})$/u;

/** Null for anything else: a browser's id from before, or none. */
export const parseCursor = (cursor: string | null): ThreadPosition | null => {
  const groups = cursor === null ? undefined : CURSOR.exec(cursor)?.groups;
  if (groups === undefined) {
    return null;
  }
  return {
    index: Number(groups.index),
    line: Number(groups.line),
    session: Number(groups.session),
  };
};

/** Positive when `a` was recorded after `b`. */
export const comparePositions = (a: ThreadPosition, b: ThreadPosition) =>
  a.session - b.session || a.line - b.line || a.index - b.index;

const textOf = (value: JsonValue | undefined) => {
  if (value === undefined || value === null) {
    return "";
  }
  const text = z.string().safeParse(value);
  return text.success ? text.data : JSON.stringify(value);
};

const runnerOf = (name: string): ThreadToolRunner => {
  if (agentToolNamed(name)) {
    return "dataembed";
  }
  return SANDBOX_TOOLS.has(name) ? "sandbox" : "other";
};

const shownInput = (runner: ThreadToolRunner, name: string, input: JsonValue | undefined) => {
  const given = jsonObjectSchema.safeParse(input).data ?? {};
  const tool = runner === "dataembed" ? agentToolNamed(name) : undefined;
  if (!tool) {
    return given;
  }
  const masked = maskWriteOnly(tool, given);
  return masked !== undefined && isJsonObject(masked) ? masked : {};
};

type ToolResult = Extract<ThreadEvent, { kind: "toolResult" }>;

const summarized = (text: string) => truncate(text, MAX_SUMMARY_CHARS);

const toolResultOf = (id: string, toolUseId: string, { data }: CallSettled): ToolResult => {
  const result: Pick<ToolResult, "id" | "kind" | "toolUseId"> = {
    id,
    kind: "toolResult",
    toolUseId,
  };
  switch (data.outcome) {
    // A dataembed tool answers its outcome as data (`runAgentTool`), so a call eve completed may
    // still be held or failed; any other tool's output is what it answered.
    case "completed": {
      const outcome = agentCallOutcomeSchema.safeParse(data.output).data;
      if (outcome === undefined) {
        return { ...result, outcome: "done", summary: summarized(textOf(data.output)) };
      }
      if (outcome.kind === "held") {
        return { ...result, approvalId: outcome.approval.id, outcome: "held" };
      }
      return {
        ...result,
        outcome: outcome.kind === "ran" ? "done" : "failed",
        summary: summarized(outcome.text),
      };
    }
    // Its turn stopped first (the person's stop, the budget), or the model was asked again.
    case "interrupted":
    case "abandoned": {
      return { ...result, outcome: "stopped" };
    }
    // It threw or was refused, or settled in a way a newer eve added.
    default: {
      const why = data.error?.message ?? data.reason ?? data.outcome;
      return { ...result, outcome: "failed", summary: summarized(why) };
    }
  }
};

/** Whether the budget hook stopped the turn. */
export const cancelledForBudget = ({ data }: TurnSettled) =>
  data.outcome === "cancelled" &&
  data.cause !== undefined &&
  "hook" in data.cause &&
  data.cause.hook === BUDGET_HOOK;

const stopReasonOf = (settled: TurnSettled): ThreadStopReason => {
  switch (settled.data.outcome) {
    case "completed":
    case "cancelled": {
      return cancelledForBudget(settled) ? "budgetReached" : "endTurn";
    }
    case "failed": {
      return "retriesExhausted";
    }
    default: {
      return "other";
    }
  }
};

/** How eve settles a delivery no turn read: dropped with a stopped turn, refused, or failed. */
const UNREAD_OUTCOMES: ReadonlySet<DeliveryOutcome> = new Set(["ignored", "refused", "failed"]);

/** What the panel shows of one recorded event; null for what it doesn't show, progress included. */
export const recordedThreadEvent = (
  fact: Fact | Progress,
  at: ThreadPosition,
): ThreadEvent | null => {
  const id = cursorOf(at);
  const own = (eveId: string) => threadEntityId(at.session, eveId);
  switch (fact.type) {
    case "delivery.consumed": {
      const text = fact.data.parts.flatMap((part) => (part.kind === "text" ? [part.text] : []));
      return text.length === 0
        ? null
        : { id: own(fact.data.deliveryId), kind: "message", role: "person", text: text.join("\n") };
    }
    // Read deliveries settle too (handled, applied): only one that ended unread is news.
    case "delivery.settled": {
      return UNREAD_OUTCOMES.has(fact.data.outcome)
        ? { id, kind: "messageUnread", messageId: own(fact.data.deliveryId) }
        : null;
    }
    case "content.completed": {
      return fact.data.kind === "text"
        ? {
            id: own(fact.data.partId),
            kind: "message",
            role: "agent",
            text: textOf(fact.data.value),
          }
        : null;
    }
    case "call.requested": {
      const { callId, capability, input } = fact.data;
      if (capability.kind === "control" || capability.hidden === true) {
        return null;
      }
      const runner = runnerOf(capability.name);
      return {
        id: own(callId),
        input: shownInput(runner, capability.name, input),
        kind: "toolUse",
        name: capability.name,
        runner,
      };
    }
    case "call.settled": {
      return toolResultOf(id, own(fact.data.callId), fact);
    }
    case "turn.started": {
      return { id, kind: "status", status: "running" };
    }
    case "turn.settled": {
      return { id, kind: "status", status: "idle", stopReason: stopReasonOf(fact) };
    }
    case "model.retried": {
      return { id, kind: "error", message: fact.data.error.message, retrying: true };
    }
    case "model.settled": {
      return fact.data.outcome === "failed" && fact.data.error !== undefined
        ? { id, kind: "error", message: fact.data.error.message, retrying: false }
        : null;
    }
    default: {
      return null;
    }
  }
};

/**
 * Text streams only for a part announced on this stream (its first delta names its kind): one
 * begun before the stream opened would show from its middle, so it waits for its message.
 */
export const textStreamer = (session: number) => {
  const streaming = new Set<string>();
  return (event: Fact | Progress): ThreadEvent[] => {
    if (event.type !== "content.delta") {
      return [];
    }
    const { delta, kind, partId } = event.data;
    const messageId = threadEntityId(session, partId);
    if (kind === "text") {
      streaming.add(partId);
      return [
        { kind: "textStart", messageId },
        { kind: "textDelta", messageId, text: delta },
      ];
    }
    return streaming.has(partId) ? [{ kind: "textDelta", messageId, text: delta }] : [];
  };
};
