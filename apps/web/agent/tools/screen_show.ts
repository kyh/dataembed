import {
  SCREEN_SHOW_DESCRIPTION,
  SCREEN_SHOW_TOOL,
  screenShowInputSchema,
} from "@repo/contract/agent/screen-show";
import { defineDynamic, defineTool } from "eve/tools";

export default defineDynamic(async (ctx) => {
  const { agentCallModelOutput, runScreenShow, sessionHasScreen } =
    await import("@repo/service/agent/eve-agent");

  const shows = await ctx.memo(
    ["screen", ctx.turn?.id ?? null],
    async () => await sessionHasScreen(ctx.session.auth.current),
  );

  const tool = defineTool({
    description: SCREEN_SHOW_DESCRIPTION,
    execute: async (input, call) => await runScreenShow(call.session.auth.current, input),
    inputSchema: screenShowInputSchema,
    toModelOutput: agentCallModelOutput,
  });

  return Object.fromEntries(shows ? [[SCREEN_SHOW_TOOL, tool]] : []);
});
