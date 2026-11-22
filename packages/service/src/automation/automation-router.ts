import { os, requireWorkspace } from "../orpc";
import {
  createAutomation,
  deleteAutomation,
  getAutomation,
  listAutomations,
  pauseAutomation,
  resumeAutomation,
  updateAutomation,
} from "./automations";

const automations = os.automations.use(requireWorkspace);

export const automationRouter = {
  create: automations.create.handler(({ context, input }) =>
    createAutomation(context.workspace, input),
  ),
  delete: automations.delete.handler(async ({ context, input }) => ({
    deleted: await deleteAutomation(context.workspace, input.automationId),
  })),
  get: automations.get.handler(({ context, input }) =>
    getAutomation(context.workspace, input.automationId),
  ),
  list: automations.list.handler(async ({ context }) => ({
    automations: await listAutomations(context.workspace),
  })),
  pause: automations.pause.handler(async ({ context, input }) => ({
    automation: await pauseAutomation(context.workspace, input.automationId),
  })),
  resume: automations.resume.handler(async ({ context, input }) => ({
    automation: await resumeAutomation(context.workspace, input.automationId),
  })),
  update: automations.update.handler(({ context, input }) =>
    updateAutomation(context.workspace, input),
  ),
};
