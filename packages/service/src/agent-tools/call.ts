// One agent tool call, for MCP and the copilot alike: through the app router as the caller, so
// auth, scopes and DTO projections are the router's own. Every failure is a tool error.
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { db } from "@repo/db/drizzle-client";

import { databaseUnavailable, notFound } from "../crm/errors";
import { isDatabaseUnavailable } from "../datasource/driver-error";
import type { ORPCContext, RequestPrincipal } from "../orpc-context";
import { MAX_READ_RESULT_CHARS } from "./compact";
import type { PresentView } from "./presenters/presenter";
import type { AgentTool, AgentToolInput } from "./registry";
import { agentToolErrorMessage, invalidInputMessage } from "./tool-errors";

export type AgentPrincipal = Extract<RequestPrincipal, { kind: "agent" | "api_key" | "oauth" }>;

type AgentCallOutcome =
  | { ok: true; text: string; value: JsonValue }
  | { message: string; ok: false };

const organizationOf = (principal: AgentPrincipal) => {
  switch (principal.kind) {
    case "api_key": {
      return principal.key.organizationId;
    }
    case "agent": {
      return principal.organizationId;
    }
    case "oauth": {
      return principal.grant.organizationId;
    }
    default: {
      throw principal satisfies never;
    }
  }
};

// This runs before the router, so an outage is mapped here as the router's backstop maps it.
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

const viewOf = async (principal: AgentPrincipal, origin: string): Promise<PresentView> => {
  const organizationId = organizationOf(principal);
  const workspace = await workspaceRowOf(organizationId);
  if (!workspace) {
    throw notFound("This workspace no longer exists.");
  }
  return { organizationId, origin, workspace: workspace.slug };
};

const NARROWING_INPUTS = new Map([
  ["attributeIds", "fewer attributes (attributeIds)"],
  ["filter", "a filter"],
  ["limit", "a smaller limit"],
  ["object", "one object (object)"],
  ["search", "a search"],
  ["tables", "fewer tables (tables)"],
]);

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
