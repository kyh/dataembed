/**
 * One agent tool call, the same for MCP and the copilot: validate the input with the tool's
 * schema, call the procedure through the app router as the caller's principal (so auth, scopes,
 * roles, validation and DTO projections are the router's own), and present the result for a
 * model. Every failure is a tool error with a message for the model, never an exception.
 */
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { db } from "@repo/db/drizzle-client";
import { call, getRouter, Procedure } from "@orpc/server";

import type { ORPCContext, RequestPrincipal } from "../orpc-context";
import { appRouter } from "../root-router";
import { MAX_READ_RESULT_CHARS } from "./compact";
import type { PresentView } from "./presenters";
import { passThrough } from "./presenters";
import type { AgentTool } from "./registry";
import { agentToolErrorMessage, invalidInputMessage } from "./tool-errors";

/**
 * The principals agent tools act as: a workspace API key or a connected app (over MCP), or the
 * copilot for its person.
 */
export type AgentPrincipal = Extract<RequestPrincipal, { kind: "api_key" | "copilot" | "oauth" }>;

export type AgentCallOutcome = { ok: true; value: JsonValue } | { message: string; ok: false };

const viewOf = (principal: AgentPrincipal, origin: string): PresentView => {
  switch (principal.kind) {
    case "api_key": {
      return {
        organizationId: principal.key.organizationId,
        origin,
        readsRecords: principal.key.scopes.includes("records:read"),
      };
    }
    case "copilot": {
      return { organizationId: principal.organizationId, origin, readsRecords: true };
    }
    case "oauth": {
      return {
        organizationId: principal.grant.organizationId,
        origin,
        readsRecords: principal.grant.scopes.includes("records:read"),
      };
    }
    default: {
      throw principal satisfies never;
    }
  }
};

/** A procedure without a presenter: its result passes through (`passThrough`). */
const callPlain = async (
  tool: AgentTool,
  input: Readonly<JsonObject>,
  context: ORPCContext,
): Promise<JsonValue> => {
  const procedure = getRouter(appRouter, tool.path);
  if (!(procedure instanceof Procedure)) {
    throw new TypeError(`No procedure at ${tool.path.join(".")}.`);
  }
  return passThrough(await call(procedure, input, { context }));
};

/** The optional inputs that make a read smaller, and how a refusal names them. */
const NARROWING_INPUTS = new Map([
  ["attributeIds", "fewer attributes (attributeIds)"],
  ["filter", "a filter"],
  ["limit", "a smaller limit"],
  ["object", "one object (object)"],
  ["search", "a search"],
  ["tables", "fewer tables (tables)"],
]);

/** A read refused for its size, naming the inputs of this tool that would make it smaller. */
const tooLarge = (tool: AgentTool, length: number) => {
  const required = new Set(tool.inputJsonSchema.required);
  const ways = Object.keys(tool.input.shape).flatMap((field) => {
    const way = NARROWING_INPUTS.get(field);
    return way && !required.has(field) ? [way] : [];
  });
  const ask =
    ways.length > 0
      ? `Ask for less: ${ways.join(", or ")}.`
      : "This tool has no input that returns less.";
  return `The result of ${tool.name} is too large to return (${length.toLocaleString("en-US")} characters). ${ask} Nothing was cut or skipped.`;
};

/**
 * Calls `tool` with `args` (the agent's JSON arguments) as `principal`. Links in the result point
 * at `origin`, the origin the principal came in on (the app's for the copilot).
 */
export const callAgentTool = async (
  principal: AgentPrincipal,
  tool: AgentTool,
  args: Readonly<JsonObject>,
  origin: string,
): Promise<AgentCallOutcome> => {
  const parsed = tool.input.safeParse(args);
  if (!parsed.success) {
    return { message: invalidInputMessage(tool.name, parsed.error.issues), ok: false };
  }
  // What the tool's schema made of the input (its defaults applied), as the JSON it is.
  const input = jsonObjectSchema.parse(parsed.data);
  const context: ORPCContext = { db, headers: new Headers(), principal };
  try {
    const value = tool.presenter
      ? await tool.presenter.present(input, { context, view: viewOf(principal, origin) })
      : await callPlain(tool, input, context);
    const { length } = JSON.stringify(value);
    if (tool.access.kind === "read" && length > MAX_READ_RESULT_CHARS) {
      return { message: tooLarge(tool, length), ok: false };
    }
    return { ok: true, value };
  } catch (error) {
    return { message: agentToolErrorMessage(tool.name, error), ok: false };
  }
};
