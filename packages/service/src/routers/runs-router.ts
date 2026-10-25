/** Runs: long plugin work. Reading and cancelling them is plugin work too: `plugins:run`. */
import { os, requireWorkspace } from "../orpc";
import { cancelRun, getRun, listRuns } from "../runs/runs";

const runner = os.runs.use(requireWorkspace("plugins:run"));

export const runsRouter = {
  cancel: runner.cancel.handler(({ context, input }) => cancelRun(context.workspace, input.id)),
  get: runner.get.handler(({ context, input }) => getRun(context.workspace, input.id)),
  list: runner.list.handler(({ context, input }) => listRuns(context.workspace, input)),
};
