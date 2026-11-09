/**
 * The agent tools as MCP and the copilot serve them: one per agent-callable procedure of the
 * contract (`agentCatalog`), with its presenter and input schema (the procedure's own, with the
 * agent page size a presenter sets), that schema as JSON Schema, MCP annotations from its access,
 * and whether the copilot asks the person first. Built once at module load; a caller gets the
 * tools its role and scopes allow (`agentToolsFor`), the same set on both surfaces.
 */
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import { agentCatalog, toolDescription } from "@repo/contract/agent-catalog";
import type { AgentAccess } from "@repo/contract/access";
import type { Tool, ToolAnnotations } from "@modelcontextprotocol/server";
import { specTypeSchemas } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { ProcedureCaller } from "../workspace/procedure-access";
import { accessRefusal } from "../workspace/procedure-access";
import { presenterOf } from "./presenters/index";
import type { Presenter } from "./presenters/presenter";

/** A tool's input as JSON Schema, as MCP `tools/list` sends it. */
type ToolInputJsonSchema = Tool["inputSchema"];

/** A tool's input as an agent sends it, or once its schema validated it. */
export type AgentToolInput = z.output<z.ZodObject>;

export interface AgentTool extends AgentToolInfo {
  annotations: ToolAnnotations;
  /** Validates (and defaults) an agent's input before the router sees it (`present` checks it). */
  input: z.ZodObject;
  inputJsonSchema: ToolInputJsonSchema;
  /** The description a model reads: the agent description and the access line. */
  modelDescription: string;
  /** The copilot asks the person before every call: writes, and calls that reach outside. */
  needsApproval: boolean;
  present: Presenter["present"];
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

/**
 * Drops the pattern zod writes beside `format: "uuid"`: about 180 characters that repeat what the
 * format says, on every id a tool takes, and the router checks the id anyway.
 */
const withoutFormatPatterns: NonNullable<z.core.ToJSONSchemaParams["override"]> = ({
  jsonSchema,
}) => {
  if (jsonSchema.format === "uuid") {
    delete jsonSchema.pattern;
  }
};

/** The input as JSON Schema, checked against what MCP accepts as a tool's (the spec's `Tool`). */
const jsonSchemaOf = (name: string, input: z.ZodObject): ToolInputJsonSchema => {
  const { $schema: _dialect, ...inputSchema } = z.toJSONSchema(input, {
    io: "input",
    override: withoutFormatPatterns,
  });
  const checked = specTypeSchemas.Tool["~standard"].validate({ inputSchema, name });
  if (checked.issues) {
    throw new Error(
      `${name}'s input isn't an MCP tool input: ${checked.issues.map((issue) => issue.message).join("; ")}`,
    );
  }
  return checked.value.inputSchema;
};

const buildTool = (tool: AgentToolInfo): AgentTool => {
  const { input, present } = presenterOf(tool.path);
  return {
    ...tool,
    annotations: annotationsOf(tool),
    input,
    inputJsonSchema: jsonSchemaOf(tool.name, input),
    modelDescription: toolDescription(tool),
    needsApproval: needsApproval(tool.access),
    present,
  };
};

/** Every agent tool, in contract order. */
export const AGENT_TOOLS: readonly AgentTool[] = agentCatalog().map(buildTool);

const TOOLS_BY_NAME = new Map(AGENT_TOOLS.map((tool) => [tool.name, tool]));

/** The tool named `name`, if there is one. */
export const findAgentTool = (name: string) => TOOLS_BY_NAME.get(name);

/** A tool as MCP `tools/list` sends it. */
export const listedTool = (tool: AgentTool): Tool => ({
  annotations: tool.annotations,
  description: tool.modelDescription,
  inputSchema: tool.inputJsonSchema,
  name: tool.name,
  title: tool.summary,
});

/** The tools `caller` may call, in contract order: those the router would let it call. */
export const agentToolsFor = (caller: ProcedureCaller) =>
  AGENT_TOOLS.filter((tool) => accessRefusal(caller, tool.access) === null);
