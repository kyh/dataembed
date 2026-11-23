import { defineDynamic, defineTool } from "eve/tools";

export default defineDynamic(async (ctx) => {
  const { agentCallModelOutput, agentToolNamesFor, agentToolsNamed, runAgentTool } =
    await import("@repo/service/agent/eve-agent");

  const names = await ctx.memo(["tools", ctx.turn?.id ?? null], () =>
    agentToolNamesFor(ctx.session.auth.current),
  );

  return Object.fromEntries(
    agentToolsNamed(names).map((tool) => [
      tool.name,
      defineTool({
        deferred: !tool.listed,
        description: tool.modelDescription,
        execute: (input, call) => runAgentTool(call.session.auth.current, tool, input),
        inputSchema: tool.input,
        toModelOutput: agentCallModelOutput,
      }),
    ]),
  );
});
