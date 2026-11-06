/**
 * One agent tool call, the same for MCP and the copilot: validate the input with the tool's
 * schema, call the procedure through the app router as the caller's principal (so auth, scopes,
 * roles, validation and DTO projections are the router's own), and present the result for a
 * model (`presenters.ts`). Every failure is a tool error with a message for the model, never an
 * exception.
 */
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { db } from "@repo/db/drizzle-client";

import { databaseUnavailable, notFound } from "../crm/errors";
import { isDatabaseUnavailable } from "../datasource/postgres/driver-error";
import type { ORPCContext, RequestPrincipal } from "../orpc-context";
import { MAX_READ_RESULT_CHARS } from "./compact";
import type { PresentView } from "./presenters";
import type { AgentTool, AgentToolInput } from "./registry";
import { agentToolErrorMessage, invalidInputMessage } from "./tool-errors";

/**
 * The principals agent tools act as: a workspace API key or a connected app (over MCP), or the
 * copilot for its person.
 */
export type AgentPrincipal = Extract<RequestPrincipal, { kind: "api_key" | "copilot" | "oauth" }>;

/** A call's result as JSON for a model (its text, as MCP sends it, and its value), or why not. */
type AgentCallOutcome =
  | { ok: true; text: string; value: JsonValue }
  | { message: string; ok: false };

/** The principal's workspace, and whether it may read records. */
const standingOf = (principal: AgentPrincipal) => {
  switch (principal.kind) {
    case "api_key": {
      return {
        organizationId: principal.key.organizationId,
        readsRecords: principal.key.scopes.includes("records:read"),
      };
    }
    case "copilot": {
      return { organizationId: principal.organizationId, readsRecords: true };
    }
    case "oauth": {
      return {
        organizationId: principal.grant.organizationId,
        readsRecords: principal.grant.scopes.includes("records:read"),
      };
    }
    default: {
      throw principal satisfies never;
    }
  }
};

/**
 * The workspace's row; an outage of our database is SERVICE_UNAVAILABLE, its cause logged, as the
 * router's backstop does (this runs before the call reaches the router).
 */
const workspaceRowOf = async (organizationId: string) => {
  try {
    return await db.query.organization.findFirst({
      columns: { slug: true },
      where: { id: organizationId },
    });
  } catch (error) {
    if (!isDatabaseUnavailable(error)) {
      throw error;
    }
    console.error("[agent-tools] database unavailable", error);
    throw databaseUnavailable(error);
  }
};

/**
 * Who a result is for: the principal's workspace, with its slug, which every record link names
 * (`/<slug>/objects/…`). NOT_FOUND once the workspace is gone.
 */
const viewOf = async (principal: AgentPrincipal, origin: string): Promise<PresentView> => {
  const standing = standingOf(principal);
  const workspace = await workspaceRowOf(standing.organizationId);
  if (!workspace) {
    throw notFound("This workspace no longer exists.");
  }
  return { ...standing, origin, workspace: workspace.slug };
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
 * Calls `tool` with `args` (the agent's arguments, which its schema validates) as `principal`.
 * Links in the result point at `origin`, the origin the principal came in on (the app's for the
 * copilot).
 */
export const callAgentTool = async (
  principal: AgentPrincipal,
  tool: AgentTool,
  args: AgentToolInput,
  origin: string,
): Promise<AgentCallOutcome> => {
  const context: ORPCContext = { headers: new Headers(), principal };
  try {
    const presented = await tool.present(args, { context, view: await viewOf(principal, origin) });
    if (!presented.ok) {
      return { message: invalidInputMessage(tool.name, presented.issues), ok: false };
    }
    const { length } = presented.text;
    if (tool.access.kind === "read" && length > MAX_READ_RESULT_CHARS) {
      return { message: tooLarge(tool, length), ok: false };
    }
    return presented;
  } catch (error) {
    return { message: agentToolErrorMessage(tool.name, error), ok: false };
  }
};
