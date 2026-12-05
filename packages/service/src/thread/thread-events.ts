import { agentToolNamed, maskWriteOnly } from "@repo/contract/agent-catalog";
import { truncate } from "@repo/contract/text";
import type {
  ThreadEvent,
  ThreadStopReason,
  ThreadToolRunner,
} from "@repo/contract/thread/thread-event-schema";
import { isJsonObject, jsonObjectSchema } from "@repo/contract/value/value-schema";
import type {
  CallSettled,
  DeliveryOutcome,
  Fact,
  JsonValue,
  Progress,
  TurnSettled,
} from "eve/events";
import type { BashToolOutput } from "eve/tools/bash";
import { z } from "zod";

import { agentCallOutcomeSchema } from "../agent-tools/call-outcome.ts";
import { isJobEndedNotice } from "../agent/job-events.ts";

const MAX_SUMMARY_CHARS = 2000;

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
export const parseCursor = (cursor: string | null) => {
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

const runnerOf = (name: string) => {
  if (agentToolNamed(name)) {
    return "dataembed" satisfies ThreadToolRunner;
  }

  return (SANDBOX_TOOLS.has(name) ? "sandbox" : "other") satisfies ThreadToolRunner;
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

const bashOutputSchema: z.ZodType<BashToolOutput> = z.discriminatedUnion("status", [
  z.strictObject({
    exitCode: z.number(),
    status: z.literal("completed"),
    stderr: z.string(),
    stdout: z.string(),
    truncated: z.boolean(),
  }),
  z.strictObject({
    message: z.string(),
    outputDirectory: z.string(),
    pid: z.number(),
    status: z.literal("running"),
    stderr: z.string(),
    stdout: z.string(),
    truncated: z.boolean(),
  }),
]);

const bashResultOf = (
  result: Pick<ToolResult, "id" | "kind" | "toolUseId">,
  bash: BashToolOutput,
) => {
  const printed = [bash.stdout, bash.stderr && `[stderr]\n${bash.stderr}`]
    .flatMap((stream) => {
      if (stream.length === 0) {
        return [];
      }

      return [stream.endsWith("\n") ? stream : `${stream}\n`];
    })
    .join("\n");

  if (bash.status === "running") {
    return {
      ...result,
      outcome: "done",
      summary: summarized(`${printed}${bash.message}`),
    } satisfies ToolResult;
  }

  return (
    bash.exitCode === 0
      ? {
          ...result,
          outcome: "done",
          summary: summarized(printed === "" ? "(no output)" : printed),
        }
      : {
          ...result,
          outcome: "failed",
          summary: summarized(`${printed}[exit code: ${bash.exitCode}]`),
        }
  ) satisfies ToolResult;
};

const toolResultOf = (id: string, toolUseId: string, { data }: CallSettled) => {
  const result: Pick<ToolResult, "id" | "kind" | "toolUseId"> = {
    id,
    kind: "toolResult",
    toolUseId,
  };

  switch (data.outcome) {
    case "completed": {
      const outcome = agentCallOutcomeSchema.safeParse(data.output).data;

      if (outcome === undefined) {
        const bash = bashOutputSchema.safeParse(data.output).data;

        return (
          bash === undefined
            ? { ...result, outcome: "done", summary: summarized(textOf(data.output)) }
            : bashResultOf(result, bash)
        ) satisfies ToolResult;
      }

      if (outcome.kind === "held") {
        return { ...result, approvalId: outcome.approval.id, outcome: "held" } satisfies ToolResult;
      }

      return {
        ...result,
        outcome: outcome.kind === "ran" ? "done" : "failed",
        summary: summarized(outcome.text),
      } satisfies ToolResult;
    }

    case "interrupted":
    case "abandoned": {
      return { ...result, outcome: "stopped" } satisfies ToolResult;
    }

    default: {
      const why = data.error?.message ?? data.reason ?? data.outcome;

      return { ...result, outcome: "failed", summary: summarized(why) } satisfies ToolResult;
    }
  }
};

/** Whether the budget hook stopped the turn. */
export const cancelledForBudget = ({ data }: TurnSettled) =>
  data.outcome === "cancelled" &&
  data.cause !== undefined &&
  "hook" in data.cause &&
  data.cause.hook === BUDGET_HOOK;

const stopReasonOf = (settled: TurnSettled) => {
  switch (settled.data.outcome) {
    case "completed":
    case "cancelled": {
      return (cancelledForBudget(settled) ? "budgetReached" : "endTurn") satisfies ThreadStopReason;
    }

    case "failed": {
      return "retriesExhausted" satisfies ThreadStopReason;
    }

    default: {
      return "other" satisfies ThreadStopReason;
    }
  }
};

const UNREAD_OUTCOMES: ReadonlySet<DeliveryOutcome> = new Set(["ignored", "refused", "failed"]);

/** What the panel shows of one recorded event; null for what it doesn't show, progress included. */
export const recordedThreadEvent = (fact: Fact | Progress, at: ThreadPosition) => {
  const id = cursorOf(at);
  const own = (eveId: string) => threadEntityId(at.session, eveId);

  switch (fact.type) {
    case "delivery.consumed": {
      const text = fact.data.parts.flatMap((part) => (part.kind === "text" ? [part.text] : []));

      return (
        text.length === 0 || text.some(isJobEndedNotice)
          ? null
          : {
              id: own(fact.data.deliveryId),
              kind: "message",
              role: "user",
              text: text.join("\n"),
            }
      ) satisfies ThreadEvent | null;
    }

    case "delivery.settled": {
      return (
        UNREAD_OUTCOMES.has(fact.data.outcome)
          ? { id, kind: "messageUnread", messageId: own(fact.data.deliveryId) }
          : null
      ) satisfies ThreadEvent | null;
    }

    case "content.completed": {
      return (
        fact.data.kind === "text"
          ? {
              id: own(fact.data.partId),
              kind: "message",
              role: "agent",
              text: textOf(fact.data.value),
            }
          : null
      ) satisfies ThreadEvent | null;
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
      } satisfies ThreadEvent | null;
    }

    case "call.settled": {
      return toolResultOf(id, own(fact.data.callId), fact);
    }

    case "turn.started": {
      return { id, kind: "status", status: "running" } satisfies ThreadEvent | null;
    }

    case "turn.settled": {
      return {
        id,
        kind: "status",
        status: "idle",
        stopReason: stopReasonOf(fact),
      } satisfies ThreadEvent | null;
    }

    case "session.ended": {
      return (
        fact.data.outcome === "failed"
          ? { id, kind: "status", status: "idle", stopReason: "other" }
          : null
      ) satisfies ThreadEvent | null;
    }

    case "model.retried": {
      return {
        id,
        kind: "error",
        message: fact.data.error.message,
        retrying: true,
      } satisfies ThreadEvent | null;
    }

    case "model.settled": {
      return (
        fact.data.outcome === "failed" && fact.data.error !== undefined
          ? { id, kind: "error", message: fact.data.error.message, retrying: false }
          : null
      ) satisfies ThreadEvent | null;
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

  return (event: Fact | Progress) => {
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
      ] satisfies ThreadEvent[];
    }

    return (
      streaming.has(partId) ? [{ kind: "textDelta", messageId, text: delta }] : []
    ) satisfies ThreadEvent[];
  };
};
