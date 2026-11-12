import { agentToolNamed, maskWriteOnly } from "@repo/contract/agent-catalog";
import type { ThreadEvent, ThreadToolRunner } from "@repo/contract/agent/thread-event-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { isJsonObject } from "@repo/contract/crm/value-schema";
import { jsonFromText } from "@repo/contract/crm/value-text";
import { truncate } from "@repo/contract/text";

import { pendingApprovalIdIn } from "../agent-tools/call-outcome";
import type { AgentEvent, AgentToolRunner } from "./platform";
import { DATAEMBED_MCP_SERVER } from "./platform";

/** A tool result as the panel shows it; the agent read it whole. */
const MAX_SUMMARY_CHARS = 2000;

const PAGE_CONTEXT_OPEN = "\n\n<page-context>\n";
const PAGE_CONTEXT_CLOSE = "\n</page-context>";

/** The page context is for that turn only; the panel strips it again (`withoutPageContext`). */
export const withPageContext = (text: string, context: JsonObject | undefined) =>
  context === undefined || Object.keys(context).length === 0
    ? text
    : `${text}${PAGE_CONTEXT_OPEN}${JSON.stringify(context)}${PAGE_CONTEXT_CLOSE}`;

export const withoutPageContext = (text: string) => {
  const at = text.lastIndexOf(PAGE_CONTEXT_OPEN);
  if (at === -1 || !text.endsWith(PAGE_CONTEXT_CLOSE)) {
    return text;
  }
  const block = jsonFromText(text.slice(at + PAGE_CONTEXT_OPEN.length, -PAGE_CONTEXT_CLOSE.length));
  // Anything but a JSON object is no block we wrote: the person typed it.
  return block !== undefined && isJsonObject(block) ? text.slice(0, at) : text;
};

const runnerOf = (runner: AgentToolRunner): ThreadToolRunner => {
  if (runner.kind === "sandbox") {
    return "sandbox";
  }
  return runner.kind === "mcp" && runner.server === DATAEMBED_MCP_SERVER ? "dataembed" : "other";
};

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
    case "previewStart": {
      return { kind: "textStart", messageId: event.eventId };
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
    case "other": {
      return null;
    }
    default: {
      throw event satisfies never;
    }
  }
};
