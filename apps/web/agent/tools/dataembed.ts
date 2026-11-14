import { defineDynamic, defineTool } from "eve/tools";

// One tool per procedure agents may call, as the session's person may call them this turn; each
// call is checked again as it runs. A call answers its outcome (ran, held or failed) as data, which
// the thread keeps; the model reads its text.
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
        description: tool.modelDescription,
        execute: (input, call) => runAgentTool(call.session.auth.current, tool, input),
        inputSchema: tool.input,
        toModelOutput: agentCallModelOutput,
      }),
    ]),
  );
});
