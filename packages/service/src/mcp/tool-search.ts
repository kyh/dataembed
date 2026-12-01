import type { ToolAnnotations } from "@modelcontextprotocol/server";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import { z } from "zod";

import type { AgentTool, AgentToolInput } from "../agent-tools/registry.ts";
import { jsonSchemaOf, listedTool } from "../agent-tools/registry.ts";

export const SEARCH_TOOL = "tools_search";
export const CALL_TOOL = "tools_call";

const MAX_MATCHES = 10;

const searchToolsInput = z.object({
  limit: z.number().int().min(1).max(MAX_MATCHES).default(5),
  query: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      "Words naming the work (views, change a layout, automation). Left out: every tool's name and title",
    ),
});

const callToolInput = z.object({
  input: jsonObjectSchema.default({}).describe("Its arguments, as tools_search's inputSchema says"),
  name: z.string().trim().min(1).max(64).describe("The tool's name, as tools_search returns it"),
});

const SEARCH_ANNOTATIONS = {
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
  readOnlyHint: true,
  title: "Find a tool",
} satisfies ToolAnnotations;

const CALL_ANNOTATIONS = {
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
  readOnlyHint: false,
  title: "Call a tool",
} satisfies ToolAnnotations;

export const META_TOOLS = [
  {
    annotations: SEARCH_ANNOTATIONS,
    description:
      "Finds the tools that aren't listed: views and layouts, plugins and actions, automations and jobs, objects, fields and schema changes, saved queries and SQL writes, data sources, the team, keys and the workspace. Answers the best matches with each one's description and inputSchema; without a query, every tool's name and title. Call one with tools_call.",
    inputSchema: jsonSchemaOf(SEARCH_TOOL, searchToolsInput),
    name: SEARCH_TOOL,
    title: SEARCH_ANNOTATIONS.title,
  },
  {
    annotations: CALL_ANNOTATIONS,
    description:
      "Calls a tool tools_search found, by its name, with its input. It runs, is refused or waits for approval exactly as that tool does.",
    inputSchema: jsonSchemaOf(CALL_TOOL, callToolInput),
    name: CALL_TOOL,
    title: CALL_ANNOTATIONS.title,
  },
];

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word.length > 1);

const scoreOf = (tool: AgentTool, query: string, words: readonly string[]) => {
  if (tool.name === query) {
    return Number.POSITIVE_INFINITY;
  }

  const name = new Set(wordsOf(tool.name));
  const text = new Set(wordsOf(`${tool.summary} ${tool.description}`));

  return words.reduce(
    (score, word) => score + (name.has(word) ? 3 : 0) + (text.has(word) ? 1 : 0),
    tool.name.startsWith(query) ? 5 : 0,
  );
};

const matchesOf = (tools: readonly AgentTool[], query: string, limit: number) => {
  const words = wordsOf(query);

  return tools
    .flatMap((tool) => {
      const score = scoreOf(tool, query.toLowerCase(), words);

      return score > 0 ? [{ score, tool }] : [];
    })
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ tool }) => {
      const { annotations, description, inputSchema, name } = listedTool(tool);

      return { annotations, description, inputSchema, name };
    });
};

export const searchTools = (tools: readonly AgentTool[], args: AgentToolInput) => {
  const parsed = searchToolsInput.safeParse(args);

  if (!parsed.success) {
    return {
      ok: false,
      text: `Invalid input for ${SEARCH_TOOL}: ${z.prettifyError(parsed.error)}`,
    } as const;
  }

  const { limit, query } = parsed.data;

  if (query === undefined || query === "") {
    return {
      ok: true,
      text: JSON.stringify({
        tools: tools.map((tool) => ({ name: tool.name, title: tool.summary })),
      }),
    } as const;
  }

  const matches = matchesOf(tools, query, limit);

  return {
    ok: true,
    text: JSON.stringify(
      matches.length > 0
        ? { tools: matches }
        : {
            tools: [],
            hint: "Nothing matched: search again in other words, or leave out query to see every tool.",
          },
    ),
  } as const;
};

export const toolCallOf = (args: AgentToolInput) => callToolInput.safeParse(args);

export const namedCall = (name: string, input: AgentToolInput) =>
  ({ data: { input, name }, success: true }) as const;
