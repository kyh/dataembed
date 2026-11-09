// One tool per agent-callable procedure, built once at module load: MCP and the copilot serve a
// caller the same set for its role and scopes.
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

type ToolInputJsonSchema = Tool["inputSchema"];

export type AgentToolInput = z.output<z.ZodObject>;

export interface AgentTool extends AgentToolInfo {
  annotations: ToolAnnotations;
  input: z.ZodObject;
  inputJsonSchema: ToolInputJsonSchema;
  modelDescription: string;
  needsApproval: boolean;
  present: Presenter["present"];
}

// Writes and open-world calls (a typed host, a model, search, an email) wait for the person.
const needsApproval = (access: AgentAccess) => access.kind === "write" || access.openWorld === true;

// MCP's defaults assume the worst (destructive, open world), so every hint is stated.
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

// zod writes a ~180-char pattern beside `format: "uuid"` on every id; the router checks ids anyway.
const withoutFormatPatterns: NonNullable<z.core.ToJSONSchemaParams["override"]> = ({
  jsonSchema,
}) => {
  if (jsonSchema.format === "uuid") {
    delete jsonSchema.pattern;
  }
};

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

export const AGENT_TOOLS: readonly AgentTool[] = agentCatalog().map(buildTool);

const TOOLS_BY_NAME = new Map(AGENT_TOOLS.map((tool) => [tool.name, tool]));

export const findAgentTool = (name: string) => TOOLS_BY_NAME.get(name);

export const listedTool = (tool: AgentTool): Tool => ({
  annotations: tool.annotations,
  description: tool.modelDescription,
  inputSchema: tool.inputJsonSchema,
  name: tool.name,
  title: tool.summary,
});

export const agentToolsFor = (caller: ProcedureCaller) =>
  AGENT_TOOLS.filter((tool) => accessRefusal(caller, tool.access) === null);
