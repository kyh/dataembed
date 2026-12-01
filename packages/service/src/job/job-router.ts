import { deploymentAgentRuntime } from "../agent/runtime.ts";
import { os, requireWorkspace } from "../orpc.ts";
import { cancelJob, getJob, listJobs } from "./jobs.ts";

const inWorkspace = os.jobs.use(requireWorkspace);

export const jobRouter = {
  cancel: inWorkspace.cancel.handler(async ({ context, input }) => ({
    job: await cancelJob(deploymentAgentRuntime(), context.workspace, input.jobId),
  })),
  get: inWorkspace.get.handler(async ({ context, input }) => ({
    job: await getJob(context.workspace, input),
  })),
  list: inWorkspace.list.handler(async ({ context, input }) => ({
    jobs: await listJobs(context.workspace, input),
  })),
};
