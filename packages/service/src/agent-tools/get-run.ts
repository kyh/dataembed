import { z } from "zod";

import { getRun as readRun } from "../runs/runs";
import { defineAgentTool } from "./agent-tool";
import { compactRun, compactRunEvent } from "./compact-run";

/** The latest log lines returned with a run. */
const LOG_LINES = 20;

const getRunInput = z.object({ runId: z.uuid().describe("The run id run_action returned") });

export const getRun = defineAgentTool({
  description:
    "Checks a plugin run started by run_action: its status (queued, running, completed, failed, cancelled), progress, result or error, and its latest log lines. Runs continue in the background; check again later rather than in a tight loop.",
  effects: { destructive: false, idempotent: true, openWorld: false, writes: false },
  execute: async (workspace, input) => {
    const { events, run } = await readRun(workspace, input.runId);
    return { log: events.slice(-LOG_LINES).map(compactRunEvent), run: compactRun(run) };
  },
  inputSchema: getRunInput,
  label: () => "Check a run",
  name: "get_run",
  scope: "plugins:run",
  title: "Get a run",
});
