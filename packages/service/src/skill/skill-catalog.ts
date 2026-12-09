import { createHash } from "node:crypto";

import { workspaceSkills } from "../plugin/workspace-plugins.ts";
import { hasScope } from "../workspace/procedure-access.ts";
import type { CredentialWorkspace } from "../workspace/workspace-context.ts";
import type { Skill } from "./skills.ts";
import { skillMarkdownOf, SKILLS } from "./skills.ts";

type SkillReader = Pick<CredentialWorkspace, "agentSession" | "scope">;

type SessionSkillReader = SkillReader & Pick<CredentialWorkspace, "userId" | "workspaceId">;

/** The skills whose steps this credential can take: within its scope, and the copilot's own only to a copilot thread. */
export const skillsFor = (reader: SkillReader) =>
  SKILLS.filter(
    (skill) =>
      hasScope(reader, skill.scope) &&
      (!skill.copilotOnly || reader.agentSession?.kind === "thread"),
  );

/** The skills workspace plugins add for this credential's person, within its scope. */
export const workspaceSkillsFor = async (reader: SessionSkillReader) => {
  const skills = await workspaceSkills(reader);

  return skills.flatMap(({ body, description, id, scope }) =>
    hasScope(reader, scope)
      ? [{ body, copilotOnly: false, description, name: id, scope } satisfies Skill]
      : [],
  );
};

/** The app's skills this credential gets, then its workspace's. */
export const sessionSkillsFor = async (reader: SessionSkillReader) => [
  ...skillsFor(reader),
  ...(await workspaceSkillsFor(reader)),
];

export const skillUriOf = (skill: Skill) => `skill://${skill.name}/SKILL.md`;

/** A skill as skills/list and skills/get answer it: its SKILL.md's address, its frontmatter and the file's digest and size. */
export const skillEntryOf = (skill: Skill) => {
  const bytes = Buffer.from(skillMarkdownOf(skill), "utf-8");
  const uri = skillUriOf(skill);

  return {
    frontmatter: { description: skill.description, name: skill.name },
    resources: [
      {
        digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
        size: bytes.length,
        uri,
      },
    ],
    uri,
  };
};
