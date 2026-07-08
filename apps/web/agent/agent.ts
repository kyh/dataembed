import { defineAgent } from "eve";

/**
 * Webset builder — a thin orchestrator over four deterministic tools
 * (get_webset → save_plan → run_searches → verify_results). All judgment
 * beyond planning happens inside tool code; the default file/shell harness
 * is disabled (see tools/*.ts disableTool files), so no sandbox is needed.
 */
export default defineAgent({
  model: process.env.SEARCH_AGENT_MODEL ?? "anthropic/claude-sonnet-5",
  build: {
    // The AI SDK uses dynamic imports internally, which breaks eve's
    // single-chunk authored-module bundling. Keep it external — Nitro
    // traces it from node_modules instead. Must be a direct app dep.
    externalDependencies: ["ai"],
  },
  limits: {
    // Cost backstop: a webset run is a handful of tool calls, nowhere near
    // these ceilings unless the model is looping.
    maxInputTokensPerSession: 2_000_000,
    maxOutputTokensPerSession: 100_000,
  },
});
