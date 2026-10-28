/**
 * The agent tools as MCP and the copilot serve them: one per agent-callable procedure of the
 * contract (`agentCatalog`), with its input schema (the procedure's own, with the agent page size
 * a presenter sets), that schema as JSON Schema, MCP annotations from its access, and whether the
 * copilot asks the person first. Built once at module load; a caller gets the tools its role and
 * scopes allow (`agentToolsFor`), the same set on both surfaces.
 */
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import {
  agentCatalog,
  inputSchemaOf,
  procedureAt,
  toolDescription,
} from "@repo/contract/agent-catalog";
import type { AgentAccess } from "@repo/contract/access";
import { roleReaches } from "@repo/contract/access";
import type { ListToolsResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { ToolSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope } from "../workspace/workspace-context";
import type { Presenter } from "./presenters";
import { PRESENTERS } from "./presenters";

/** A tool's input as JSON Schema, as MCP `tools/list` sends it. */
type ToolInputJsonSchema = ListToolsResult["tools"][number]["inputSchema"];

/** A tool's input once its schema validated it. */
export type AgentToolInput = z.output<z.ZodObject>;

export interface AgentTool extends AgentToolInfo {
  annotations: ToolAnnotations;
  /** Validates (and defaults) an agent's input before the router sees it. */
  input: z.ZodObject;
  inputJsonSchema: ToolInputJsonSchema;
  /** The description a model reads: the agent description and the access line. */
  modelDescription: string;
  /** The copilot asks the person before every call: writes, and calls that reach outside. */
  needsApproval: boolean;
  presenter: Presenter | undefined;
}

/**
 * The copilot's approval rule: every write and every open-world call (a typed host, a model or
 * search provider, an email) waits for the person; reads inside the workspace don't.
 */
const needsApproval = (access: AgentAccess) => access.kind === "write" || access.openWorld === true;

/**
 * MCP annotations from the access hints. MCP's defaults assume the worst (destructive, open
 * world), so every hint is stated, `destructiveHint: false` included on writes that only add.
 */
const annotationsOf = (tool: AgentToolInfo): ToolAnnotations => {
  const { destructive, idempotent, kind, openWorld } = tool.access;
  const reads = kind === "read";
  return {
    destructiveHint: reads ? false : destructive === true,
    idempotentHint: reads || idempotent === true,
    openWorldHint: openWorld === true,
    readOnlyHint: reads,
    title: tool.summary,
  };
};

/** The procedure's input with the tool's agent page size, when its presenter sets one. */
const agentInput = (tool: AgentToolInfo, presenter: Presenter | undefined): z.ZodObject => {
  const input = inputSchemaOf(procedureAt(tool.path));
  if (!presenter?.pageSize) {
    return input;
  }
  const { default: pageDefault, max } = presenter.pageSize;
  return input.extend({
    limit: z
      .number()
      .int()
      .min(1)
      .max(max)
      .default(pageDefault)
      .describe(`Page size (at most ${max})`),
  });
};

/** The input as JSON Schema, checked against what MCP accepts for a tool's input. */
const jsonSchemaOf = (input: z.ZodObject): ToolInputJsonSchema => {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(input, { io: "input" });
  return ToolSchema.shape.inputSchema.parse(schema);
};

const buildTool = (tool: AgentToolInfo): AgentTool => {
  const presenter = PRESENTERS.get(tool.path.join("."));
  const input = agentInput(tool, presenter);
  return {
    ...tool,
    annotations: annotationsOf(tool),
    input,
    inputJsonSchema: jsonSchemaOf(input),
    modelDescription: toolDescription(tool),
    needsApproval: needsApproval(tool.access),
    presenter,
  };
};

/** Every agent tool, in contract order. */
export const AGENT_TOOLS: readonly AgentTool[] = agentCatalog().map(buildTool);

const TOOLS_BY_NAME = new Map(AGENT_TOOLS.map((tool) => [tool.name, tool]));

/** The tool named `name`, if there is one. */
export const findAgentTool = (name: string) => TOOLS_BY_NAME.get(name);

/** A tool as MCP `tools/list` sends it. */
export const listedTool = (tool: AgentTool): ListToolsResult["tools"][number] => ({
  annotations: tool.annotations,
  description: tool.modelDescription,
  inputSchema: tool.inputJsonSchema,
  name: tool.name,
  title: tool.summary,
});

/**
 * Who a tool list is for: the acted-for person's role now (none for plugin and system work,
 * which no tool is for), and the scopes the caller holds.
 */
type AgentToolCaller = Pick<WorkspaceContext, "role" | "scopes">;

/** Whether `caller` may call `tool`: its role reaches the tool's, and it holds the tool's scope. */
const mayCall = (caller: AgentToolCaller, { access }: Pick<AgentToolInfo, "access">) =>
  caller.role !== null &&
  roleReaches(caller.role, access.role) &&
  (access.scope === null || hasScope(caller, access.scope));

/** The tools `caller` may call, in contract order. */
export const agentToolsFor = (caller: AgentToolCaller) =>
  AGENT_TOOLS.filter((tool) => mayCall(caller, tool));
