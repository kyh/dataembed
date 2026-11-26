import { defineDynamic, defineInstructions } from "eve/instructions";

export default defineDynamic(async (ctx) => {
  const { sessionContext } = await import("@repo/service/agent/eve-agent");

  const content = await ctx.memo(
    ["context", ctx.turn?.id ?? null],
    async () => await sessionContext(ctx.session.auth.current),
  );

  return defineInstructions({ content, role: "system" });
});
