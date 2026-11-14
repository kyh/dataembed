import { defineDynamic, defineInstructions } from "eve/instructions";

// What this session is and whom it acts for (`agent/launch.ts` in the service), and the workspace's
// notes as they are this turn.
export default defineDynamic(async (ctx) => {
  const { sessionContext } = await import("@repo/service/agent/eve-agent");
  const content = await ctx.memo(["context", ctx.turn?.id ?? null], () =>
    sessionContext(ctx.session.auth.current),
  );
  return defineInstructions({ content, role: "system" });
});
