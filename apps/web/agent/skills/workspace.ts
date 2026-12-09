import { defineDynamic, defineSkill } from "eve/skills";

export default defineDynamic(async (ctx) => {
  const { sessionWorkspaceSkills } = await import("@repo/service/agent/eve-agent");

  const skills = await ctx.memo(
    ["workspace-skills", ctx.turn?.id ?? null],
    async () => await sessionWorkspaceSkills(ctx.session.auth.current),
  );

  if (skills.length === 0) {
    return null;
  }

  return Object.fromEntries(
    skills.map(({ body, description, name }) => [
      name,
      defineSkill({ content: body, deferred: true, description }),
    ]),
  );
});
