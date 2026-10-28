import { workspaceNotes } from "@repo/service/agent-tools/workspace-notes";
import { defineDynamic, defineInstructions } from "eve/instructions";

import { copilotStanding } from "../lib/copilot-tools";

/**
 * What the workspace's people wrote for agents (the copilot instructions plugin's text, how to use
 * AI attributes…), framed as context rather than policy and resolved once per conversation so the
 * system prompt stays cacheable.
 */
export default defineDynamic({
  events: {
    "session.started": async (_event, ctx) => {
      const notes = await workspaceNotes(await copilotStanding(ctx.session.auth.current));
      return notes ? defineInstructions({ content: notes }) : null;
    },
  },
});
