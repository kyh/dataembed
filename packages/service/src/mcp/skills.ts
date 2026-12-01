import type { CallToolResult, Server } from "@modelcontextprotocol/server";
import { ProtocolError } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { AgentToolInput } from "../agent-tools/registry.ts";
import { skillEntryOf, skillUriOf } from "../skill/skill-catalog.ts";
import type { Skill } from "../skill/skills.ts";
import { skillMarkdownOf } from "../skill/skills.ts";

const SKILLS_EXTENSION = "io.modelcontextprotocol/skills";

export const SKILLS_TOOL = "skills_get";

const INVALID_PARAMS = -32_602;

const CACHE_HINT = { cacheScope: "private", ttlMs: 60 * 60 * 1000 } as const;

const MARKDOWN = "text/markdown";

const skillsGetInput = z.object({
  name: z
    .string()
    .trim()
    .max(64)
    .optional()
    .describe(
      "The skill's name, as the guide lists it. Left out: every skill's name and when to use it",
    ),
});

const text = (body: string, isError = false) =>
  ({ content: [{ text: body, type: "text" }], isError }) satisfies CallToolResult;

/** Answers skills_get for the skills this credential holds. */
export const skillsToolResult = (skills: readonly Skill[], args: AgentToolInput) => {
  const parsed = skillsGetInput.safeParse(args);

  if (!parsed.success) {
    return text(
      `Invalid input for ${SKILLS_TOOL}: name a skill, or leave name out for the list.`,
      true,
    );
  }

  const { name } = parsed.data;

  if (name === undefined) {
    return text(skills.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n"));
  }

  const skill = skills.find((held) => held.name === name);

  return skill === undefined
    ? text(
        `There is no skill named ${name} for this credential. ${SKILLS_TOOL} without a name lists them.`,
        true,
      )
    : text(skillMarkdownOf(skill));
};

/** Declares MCP's skills extension and serves each skill's SKILL.md as a resource, with skills/list and skills/get. */
// oxlint-disable-next-line typescript/no-deprecated -- the low-level Server, which the SDK keeps for what McpServer doesn't do: our own capabilities (the skills extension) and request handlers
export const registerSkills = (server: Server, skills: readonly Skill[]) => {
  server.registerCapabilities({ extensions: { [SKILLS_EXTENSION]: {} }, resources: {} });

  const skillAt = (uri: string) => skills.find((skill) => skillUriOf(skill) === uri);

  server.setRequestHandler("resources/list", () => ({
    resources: skills.map((skill) => ({
      description: skill.description,
      mimeType: MARKDOWN,
      name: skill.name,
      uri: skillUriOf(skill),
    })),
  }));

  server.setRequestHandler("resources/templates/list", () => ({ resourceTemplates: [] }));

  server.setRequestHandler("resources/read", ({ params }) => {
    const skill = skillAt(params.uri);

    if (skill === undefined) {
      throw new ProtocolError(
        INVALID_PARAMS,
        `No resource at ${params.uri}. resources/list names them.`,
      );
    }

    return { contents: [{ mimeType: MARKDOWN, text: skillMarkdownOf(skill), uri: params.uri }] };
  });

  server.setRequestHandler(
    "skills/list",
    { params: z.looseObject({ cursor: z.string().optional() }) },
    () => ({ resultType: "complete", skills: skills.map(skillEntryOf), ...CACHE_HINT }),
  );

  server.setRequestHandler(
    "skills/get",
    { params: z.looseObject({ uri: z.string() }) },
    ({ uri }) => {
      const skill = skillAt(uri);

      if (skill === undefined) {
        throw new ProtocolError(INVALID_PARAMS, `No skill at ${uri}. skills/list names them.`);
      }

      return { resultType: "complete", skill: skillEntryOf(skill), ...CACHE_HINT };
    },
  );
};
