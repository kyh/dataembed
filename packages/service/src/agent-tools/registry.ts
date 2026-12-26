import type { Tool, ToolAnnotations } from "@modelcontextprotocol/server";
import { specTypeSchemas } from "@modelcontextprotocol/server";
import { opensToVisitors } from "@repo/contract/access";
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import { agentCatalog, toolDescription } from "@repo/contract/agent-catalog";
import { z } from "zod";

import type { ProcedureCaller } from "../workspace/procedure-access.ts";
import { accessRefusal } from "../workspace/procedure-access.ts";
import { presenterOf } from "./presenters/index.ts";
import type { Presenter } from "./presenters/presenter.ts";

type ToolInputJsonSchema = Tool["inputSchema"];

export type AgentToolInput = z.output<z.ZodObject>;

export interface AgentTool extends AgentToolInfo {
  annotations: ToolAnnotations;
  input: z.ZodObject;
  inputJsonSchema: ToolInputJsonSchema;
  modelDescription: string;
  present: Presenter["present"];
}

const annotationsOf = (tool: AgentToolInfo) => {
  const { destructive, idempotent, kind, openWorld } = tool.access;
  const reads = kind === "read";

  return {
    destructiveHint: reads ? false : destructive === true,
    idempotentHint: reads || idempotent === true,
    openWorldHint: openWorld === true,
    readOnlyHint: reads,
    title: tool.summary,
  } satisfies ToolAnnotations;
};

const trimmedForListing: NonNullable<z.core.ToJSONSchemaParams["override"]> = ({
  jsonSchema,
  path,
}) => {
  if (jsonSchema.format === "uuid") {
    delete jsonSchema.pattern;
  }

  if (path.length === 0) {
    delete jsonSchema.additionalProperties;
  }
};

export const jsonSchemaOf = (name: string, input: z.ZodObject) => {
  const { $schema: _dialect, ...inputSchema } = z.toJSONSchema(input, {
    io: "input",
    override: trimmedForListing,
  });

  const checked = specTypeSchemas.Tool["~standard"].validate({ inputSchema, name });

  if (checked.issues) {
    throw new Error(
      `${name}'s input isn't an MCP tool input: ${checked.issues.map((issue) => issue.message).join("; ")}`,
    );
  }

  return checked.value.inputSchema;
};

const buildTool = (tool: AgentToolInfo) => {
  const { input, present } = presenterOf(tool.path);

  return {
    ...tool,
    annotations: annotationsOf(tool),
    input,
    inputJsonSchema: jsonSchemaOf(tool.name, input),
    modelDescription: toolDescription(tool),
    present,
  };
};

export const AGENT_TOOLS: readonly AgentTool[] = agentCatalog().map(buildTool);

const TOOLS_BY_NAME = new Map(AGENT_TOOLS.map((tool) => [tool.name, tool]));

export const findAgentTool = (name: string) => TOOLS_BY_NAME.get(name);

export const listedTool = (tool: AgentTool) => ({
  annotations: tool.annotations,
  description: tool.modelDescription,
  inputSchema: tool.inputJsonSchema,
  name: tool.name,
  title: tool.summary,
});

/** What a public demo visitor's copilot may call. */
export const VISITOR_TOOLS: readonly AgentTool[] = AGENT_TOOLS.filter((tool) =>
  opensToVisitors(tool.access),
);

export const agentToolsFor = (caller: ProcedureCaller) =>
  AGENT_TOOLS.filter((tool) => accessRefusal(caller, tool.access) === null);
