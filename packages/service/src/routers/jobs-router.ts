/** Jobs: the agent's unattended work a plugin action started (`agent/jobs.ts`). */
import { cancelJob, getJob, listJobs } from "../agent/jobs";
import { deploymentAgentRuntime } from "../agent/runtime";
import { os, requireWorkspace } from "../orpc";

/** The workspace the call acts in. */
const inWorkspace = os.jobs.use(requireWorkspace);

export const jobsRouter = {
  cancel: inWorkspace.cancel.handler(async ({ context, input }) => ({
    job: await cancelJob(deploymentAgentRuntime(), context.workspace, input.job),
  })),
  get: inWorkspace.get.handler(async ({ context, input }) => ({
    job: await getJob(deploymentAgentRuntime(), context.workspace, input),
  })),
  list: inWorkspace.list.handler(async ({ context, input }) => ({
    jobs: await listJobs(deploymentAgentRuntime(), context.workspace, input),
  })),
};
