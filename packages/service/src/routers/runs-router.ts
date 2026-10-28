/** Runs: long plugin work, read and cancelled with `plugins:run`. */
import { os, requireWorkspace } from "../orpc";
import { cancelRun, getRun, listRuns } from "../runs/runs";

const runs = os.runs.use(requireWorkspace);

export const runsRouter = {
  cancel: runs.cancel.handler(({ context, input }) => cancelRun(context.workspace, input.runId)),
  get: runs.get.handler(({ context, input }) =>
    getRun(context.workspace, input.runId, { waitSeconds: input.waitSeconds }),
  ),
  list: runs.list.handler(({ context, input }) => listRuns(context.workspace, input)),
};
