import { copilotWorkspace } from "@repo/service/agent-tools/copilot-auth";
import { collectPluginInstructions } from "@repo/service/plugins/runtime";
import { defineDynamic, defineInstructions } from "eve/instructions";

/**
 * What the workspace's enabled plugins tell the copilot (how to use AI attributes, the team's
 * own instructions…), resolved once per conversation so the system prompt stays cacheable.
 */
export default defineDynamic({
  events: {
    "session.started": async (_event, ctx) => {
      const text = await collectPluginInstructions(copilotWorkspace(ctx.session.auth.current));
      return text ? defineInstructions({ content: `# Workspace notes\n\n${text}` }) : null;
    },
  },
});
