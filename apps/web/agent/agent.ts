import { defineAgent, defineDynamic } from "eve";

import { sessionModel, stepModel } from "./lib/copilot-model";

/**
 * The built-in CRM copilot: a chat over the caller's workspace. Its only capabilities are the
 * agent tools of the contract (`tools/crm.ts`: the same ones external agents get over MCP,
 * filtered by the person's role and resolved every turn); the default harness — shell, files,
 * web, skills and the `agent` delegation tool — is off, so no sandbox is needed. Who the caller
 * is and which workspace they act in come from the verified agent token (`channels/eve.ts`),
 * never from the conversation.
 */
export default defineAgent({
  build: {
    // The AI SDK uses dynamic imports internally, which breaks eve's single-chunk authored-module
    // bundling. Keep it external — Nitro traces it from node_modules. Must be a direct app dep.
    externalDependencies: ["ai"],
  },
  defaultTools: false,
  limits: {
    // Backstops against a looping model: a long CRM chat stays far below these.
    maxInputTokensPerSession: 4_000_000,
    maxOutputTokensPerSession: 200_000,
    // Counts gateway-reported cost only (a workspace's own key reports none).
    maxTokenCostUsdPerSession: 10,
  },
  model: defineDynamic({
    events: {
      "session.started": (_event, ctx) => sessionModel(ctx.session.auth.current),
      "step.started": (_event, ctx) => stepModel(ctx.session.auth.current),
    },
  }),
});
