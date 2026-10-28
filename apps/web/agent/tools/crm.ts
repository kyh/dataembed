import { defineDynamic } from "eve/tools";

import { resolveCopilotTools } from "../lib/copilot-tools";

/**
 * Every CRM tool the person may use, by name (`records_list`, `workspace_invite`, …), resolved at
 * the start of each turn from their role now (`lib/copilot-tools.ts`).
 */
export default defineDynamic({
  events: {
    "turn.started": (_event, ctx) => resolveCopilotTools(ctx.session.auth.current),
  },
});
