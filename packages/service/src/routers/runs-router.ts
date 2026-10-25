/** STUB — the run engine replaces these handlers. Runs are plugin work: `plugins:run`. */
import { os, requireWorkspace } from "../orpc";
import { notImplemented } from "./not-implemented";

const runner = os.runs.use(requireWorkspace("plugins:run"));

export const runsRouter = {
  cancel: runner.cancel.handler(notImplemented),
  get: runner.get.handler(notImplemented),
  list: runner.list.handler(notImplemented),
};
