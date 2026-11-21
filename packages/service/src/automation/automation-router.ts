import {
  createAutomation,
  deleteAutomation,
  getAutomation,
  listAutomations,
  pauseAutomation,
  resumeAutomation,
  updateAutomation,
} from "./automations";
import { os, requireWorkspace } from "../orpc";

const automations = os.automations.use(requireWorkspace);

export const automationsRouter = {
  create: automations.create.handler(({ context, input }) =>
    createAutomation(context.workspace, input),
  ),
  delete: automations.delete.handler(async ({ context, input }) => ({
    deleted: await deleteAutomation(context.workspace, input.automation),
  })),
  get: automations.get.handler(({ context, input }) =>
    getAutomation(context.workspace, input.automation),
  ),
  list: automations.list.handler(async ({ context }) => ({
    automations: await listAutomations(context.workspace),
  })),
  pause: automations.pause.handler(async ({ context, input }) => ({
    automation: await pauseAutomation(context.workspace, input.automation),
  })),
  resume: automations.resume.handler(async ({ context, input }) => ({
    automation: await resumeAutomation(context.workspace, input.automation),
  })),
  update: automations.update.handler(({ context, input }) =>
    updateAutomation(context.workspace, input),
  ),
};
