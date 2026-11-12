import { defineDynamic, defineInstructions } from "eve/instructions";

// What this session is and whom it acts for (`agent/launch.ts` in the service).
export default defineDynamic(async (ctx) => {
  const { sessionContext } = await import("@repo/service/agent/eve-agent");
  const content = await ctx.memo("context", () => sessionContext(ctx.session.auth.current));
  return defineInstructions({ content, role: "system" });
});
