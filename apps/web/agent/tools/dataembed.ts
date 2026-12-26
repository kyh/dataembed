import { defineDynamic, defineTool } from "eve/tools";

export default defineDynamic(async (ctx) => {
  const { agentCallModelOutput, agentToolsNamed, agentToolsOffered, runAgentTool } =
    await import("@repo/service/agent/eve-agent");

  const offered = await ctx.memo(
    ["tools", ctx.turn?.id ?? null],
    async () => await agentToolsOffered(ctx.session.auth.current),
  );

  return Object.fromEntries(
    agentToolsNamed(offered).map(({ listed, tool }) => [
      tool.name,
      defineTool({
        deferred: !listed,
        description: tool.modelDescription,
        execute: async (input, call) => await runAgentTool(call.session.auth.current, tool, input),
        inputSchema: tool.input,
        toModelOutput: agentCallModelOutput,
      }),
    ]),
  );
});
