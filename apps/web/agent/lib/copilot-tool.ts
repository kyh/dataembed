/**
 * Wraps a shared agent tool (`@repo/service/agent-tools`) as one of the copilot's eve tools: same
 * description and input schema, run in the verified caller's workspace, and — for tools that
 * change data — held for the person's approval before every call.
 *
 * eve validates input with the tool's own zod schema; it's parsed once more here because eve
 * types the result through Standard Schema, which TypeScript can't relate to zod's output type
 * for a generic schema. Parsing validated input again is idempotent.
 */
import type { AgentToolDefinition } from "@repo/service/agent-tools/agent-tool";
import { copilotWorkspace } from "@repo/service/agent-tools/copilot-auth";
import { agentToolErrorMessage } from "@repo/service/agent-tools/tool-errors";
import { defineTool } from "eve/tools";
import { always, never } from "eve/tools/approval";
import type { z } from "zod";

export const copilotTool = <TInput extends z.ZodObject>(tool: AgentToolDefinition<TInput>) =>
  defineTool({
    approval: tool.effects.writes ? always() : never(),
    description: tool.description,
    execute: async (input, ctx) => {
      // The workspace comes from the verified principal only, never from tool input.
      const workspace = copilotWorkspace(ctx.session.auth.current);
      try {
        return await tool.execute(workspace, await tool.inputSchema.parseAsync(input));
      } catch (error) {
        throw new Error(agentToolErrorMessage(tool.name, error), { cause: error });
      }
    },
    inputSchema: tool.inputSchema,
    label: {
      start: (input) => {
        const parsed = tool.inputSchema.safeParse(input);
        return parsed.success ? tool.label(parsed.data) : tool.title;
      },
    },
  });
