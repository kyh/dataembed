/**
 * Agent tools: the CRM operations an agent can perform, defined once and served to both the
 * built-in copilot (eve tools in `apps/web/agent/tools`) and bring-your-own agents (the MCP
 * server). Each tool validates its input with zod, declares the API-key scope it needs and what
 * it changes, and runs through the record service or plugin runtime with the caller's
 * `WorkspaceContext` — never against a database directly — so scopes, validation and the
 * activity log (the acting principal) apply to every agent the same way.
 *
 * Results are compact JSON for a model to read: capped row counts and string lengths, values
 * keyed by attribute slug, records with their label and app path.
 */
import type { ApiKeyScope } from "@repo/contract/ai/ai-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { ORPCError } from "@orpc/server";
import type { z } from "zod";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope } from "../workspace/workspace-context";

/** What a call does, as MCP tool annotations and copilot approval policy read it. */
export interface AgentToolEffects {
  /** May overwrite or delete existing data. */
  destructive: boolean;
  /** Calling again with the same input changes nothing further. */
  idempotent: boolean;
  /** Reaches beyond the workspace (web search, model calls in plugins). */
  openWorld: boolean;
  /** Changes data: the copilot asks the person to approve each call. */
  writes: boolean;
}

export interface AgentToolDefinition<TInput extends z.ZodObject> {
  /** What the tool does and when to use it, written for a model. */
  description: string;
  effects: AgentToolEffects;
  /** Runs with the caller's workspace on validated input; returns compact JSON. */
  execute: (workspace: WorkspaceContext, input: z.output<TInput>) => Promise<JsonValue>;
  inputSchema: TInput;
  /** One line for activity feeds ("Query People"). */
  label: (input: z.output<TInput>) => string;
  /** snake_case; the name models and MCP clients call. */
  name: string;
  /**
   * Whether this particular call needs the person's approval in the copilot, when that depends
   * on the input (run_action: only actions that can change something). Omitted: the copilot
   * decides from `effects.writes` alone.
   */
  requiresApproval?: (workspace: WorkspaceContext, input: z.output<TInput>) => Promise<boolean>;
  /** The API-key scope a caller needs; null for any principal. */
  scope: ApiKeyScope | null;
  /** Human-readable name (MCP `title`). */
  title: string;
}

/** A tool with its input type erased, for registries that serve every tool the same way. */
export interface AgentTool {
  description: string;
  effects: AgentToolEffects;
  inputSchema: z.ZodObject;
  /** Validates JSON input with the tool's schema, checks the scope, and runs it. */
  invoke: (workspace: WorkspaceContext, input: JsonObject) => Promise<JsonValue>;
  name: string;
  /**
   * Whether a call with this JSON input needs approval: the definition's `requiresApproval` on
   * the parsed input; `effects.writes` when it has none; true for input that doesn't parse.
   */
  requiresApproval: (workspace: WorkspaceContext, input: JsonObject) => Promise<boolean>;
  scope: ApiKeyScope | null;
  title: string;
}

const invalidInput = (name: string, error: z.ZodError) => {
  const [issue] = error.issues;
  const where = issue && issue.path.length > 0 ? `${issue.path.map(String).join(".")}: ` : "";
  return new ORPCError("BAD_REQUEST", {
    message: `Invalid input for ${name}: ${where}${issue?.message ?? "unexpected value"}`,
  });
};

/** Checks the scope a tool needs (services check again; this fails before any work). */
export const assertToolScope = (workspace: WorkspaceContext, scope: ApiKeyScope | null) => {
  if (scope !== null) {
    assertScope(workspace, scope);
  }
};

/**
 * Defines a tool. The typed definition is what the copilot's eve tools wrap (eve validates input
 * with the same schema); `toAgentTool` erases it for the registry the MCP server serves.
 */
export const defineAgentTool = <TInput extends z.ZodObject>(
  definition: AgentToolDefinition<TInput>,
) => ({
  ...definition,
  execute: (workspace: WorkspaceContext, input: z.output<TInput>) => {
    assertToolScope(workspace, definition.scope);
    return definition.execute(workspace, input);
  },
});

/** The registry form of a tool: input arrives as JSON and is validated here. */
export const toAgentTool = <TInput extends z.ZodObject>(
  definition: AgentToolDefinition<TInput>,
): AgentTool => ({
  description: definition.description,
  effects: definition.effects,
  inputSchema: definition.inputSchema,
  invoke: async (workspace, input) => {
    assertToolScope(workspace, definition.scope);
    const parsed = await definition.inputSchema.safeParseAsync(input);
    if (!parsed.success) {
      throw invalidInput(definition.name, parsed.error);
    }
    return definition.execute(workspace, parsed.data);
  },
  name: definition.name,
  requiresApproval: async (workspace, input) => {
    const parsed = await definition.inputSchema.safeParseAsync(input);
    if (!parsed.success) {
      return true;
    }
    return definition.requiresApproval
      ? await definition.requiresApproval(workspace, parsed.data)
      : definition.effects.writes;
  },
  scope: definition.scope,
  title: definition.title,
});
