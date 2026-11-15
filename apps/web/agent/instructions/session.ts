import { defineDynamic, defineInstructions } from "eve/instructions";

// What this session is, whom it acts for, the day and the workspace's notes, each as it is this turn
// (`sessionContext` in the service's `agent/eve-agent.ts`).
export default defineDynamic(async (ctx) => {
  const { sessionContext } = await import("@repo/service/agent/eve-agent");
  const content = await ctx.memo(["context", ctx.turn?.id ?? null], () =>
    sessionContext(ctx.session.auth.current),
  );
  return defineInstructions({ content, role: "system" });
});
