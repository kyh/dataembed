import type { DynamicToolEntry } from "eve/tools";
import { defineDynamic } from "eve/tools";

/** One of eve's tools that reach outside the workspace: offered to every session but an automation's run. */
export const outboundTool = (definition: DynamicToolEntry) =>
  defineDynamic(async (ctx) => {
    const { sessionReachesOut } = await import("./eve-agent.ts");

    const reaches = await ctx.memo(
      ["reaches-out", ctx.session.id],
      async () => await sessionReachesOut(ctx.session.auth.current),
    );

    return reaches ? definition : null;
  });
