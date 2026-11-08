/**
 * A copilot thread's events as the panel sees them (`ThreadEvent`): the agent session's events
 * (`platform.ts`) cut to what a conversation shows. Messages lose the page context a turn carried,
 * tool inputs their secrets and tool results their bulk; system context, usage, workflow runs and
 * whatever else the platform records are left out.
 */
import { agentToolNamed, maskWriteOnly } from "@repo/contract/agent-catalog";
import type { ThreadEvent, ThreadToolRunner } from "@repo/contract/agent/thread-event-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { isJsonObject, jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { truncate } from "@repo/contract/text";

import { pendingApprovalIdIn } from "../agent-tools/tool-errors";
import type { AgentEvent, AgentToolRunner } from "./platform";
import { DATAEMBED_MCP_SERVER } from "./platform";

/** A tool result as the panel shows it; the agent read it whole. */
const MAX_SUMMARY_CHARS = 2000;

const PAGE_CONTEXT_OPEN = "\n\n<page-context>\n";
const PAGE_CONTEXT_CLOSE = "\n</page-context>";

/**
 * A person's message as the agent reads it: their text, then what they were looking at as they
 * wrote it (`context`, for that turn only) in a block the panel strips again (`withoutPageContext`).
 */
export const withPageContext = (text: string, context: JsonObject | undefined) =>
  context === undefined || Object.keys(context).length === 0
    ? text
    : `${text}${PAGE_CONTEXT_OPEN}${JSON.stringify(context)}${PAGE_CONTEXT_CLOSE}`;

const parsedObject = (text: string) => {
  try {
    return jsonObjectSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    // Not a block we wrote: the person typed it.
    return null;
  }
};

/** A person's message as they wrote it: without the page context block `withPageContext` added. */
export const withoutPageContext = (text: string) => {
  const at = text.lastIndexOf(PAGE_CONTEXT_OPEN);
  if (at === -1 || !text.endsWith(PAGE_CONTEXT_CLOSE)) {
    return text;
  }
  const block = text.slice(at + PAGE_CONTEXT_OPEN.length, -PAGE_CONTEXT_CLOSE.length);
  return parsedObject(block) === null ? text : text.slice(0, at);
};

const runnerOf = (runner: AgentToolRunner): ThreadToolRunner => {
  if (runner.kind === "sandbox") {
    return "sandbox";
  }
  return runner.kind === "mcp" && runner.server === DATAEMBED_MCP_SERVER ? "dataembed" : "other";
};

/** A dataembed tool's input with its secrets masked; any other tool's as it is. */
const shownInput = (runner: ThreadToolRunner, name: string, input: JsonObject): JsonObject => {
  const tool = runner === "dataembed" ? agentToolNamed(name) : undefined;
  if (!tool) {
    return input;
  }
  const masked = maskWriteOnly(tool, input);
  return masked !== undefined && isJsonObject(masked) ? masked : {};
};

const toolResultEvent = (event: Extract<AgentEvent, { kind: "toolResult" }>): ThreadEvent => {
  const approvalId = event.isError ? pendingApprovalIdIn(event.text) : null;
  return approvalId === null
    ? {
        id: event.id,
        isError: event.isError,
        kind: "toolResult",
        summary: truncate(event.text, MAX_SUMMARY_CHARS),
        toolUseId: event.toolUseId,
      }
    : { approvalId, id: event.id, kind: "approvalPending", toolUseId: event.toolUseId };
};

/** The thread event `event` is, or null for one a conversation doesn't show. */
export const toThreadEvent = (event: AgentEvent): ThreadEvent | null => {
  switch (event.kind) {
    case "userMessage": {
      return {
        id: event.id,
        kind: "message",
        role: "person",
        text: withoutPageContext(event.text),
      };
    }
    case "agentMessage": {
      return { id: event.id, kind: "message", role: "agent", text: event.text };
    }
    case "previewDelta": {
      return { index: event.index, kind: "textDelta", messageId: event.eventId, text: event.text };
    }
    case "toolUse": {
      const runner = runnerOf(event.runner);
      return {
        awaitingConfirmation: event.permission === "ask",
        id: event.id,
        input: shownInput(runner, event.name, event.input),
        kind: "toolUse",
        name: event.name,
        runner,
      };
    }
    case "toolResult": {
      return toolResultEvent(event);
    }
    case "toolConfirmation": {
      return {
        id: event.id,
        kind: "toolConfirmation",
        result: event.result,
        toolUseId: event.toolUseId,
      };
    }
    case "status": {
      return {
        id: event.id,
        kind: "status",
        status: event.status === "terminated" ? "ended" : "running",
        stopReason: null,
      };
    }
    case "idle": {
      return { id: event.id, kind: "status", status: "idle", stopReason: event.stopReason.kind };
    }
    case "error": {
      return { id: event.id, kind: "error", message: event.message, retrying: event.retrying };
    }
    case "systemMessage":
    case "usage":
    case "workflowRunCreated":
    case "workflowRunEnded":
    case "other":
    case "previewStart": {
      return null;
    }
    default: {
      throw event satisfies never;
    }
  }
};
