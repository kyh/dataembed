import { z } from "zod";

import { AGENT_READ, agentWrite } from "../access.ts";
import { workspaceProcedure } from "../base.ts";
import {
  automationDetailSchema,
  automationRefInput,
  automationSchema,
  createAutomationInput,
  createdAutomationSchema,
  updateAutomationInput,
} from "./automation-schema.ts";

const automationOutput = z.object({ automation: automationSchema });

const SPENDS = "Runs are AI use the workspace pays for, so an agent's call waits for approval.";

export const automationContract = {
  create: workspaceProcedure({
    summary: "Create an automation",
    description: `Sets up an automation: the agent runs its prompt when an object's records change, on a schedule, or when its webhook is called. It acts as its maker (at most write scope), one run at a time; changes during a run wait for the next, and its own runs' changes wake nothing. Runs are told which records changed, use only the MCP servers named, and treat what they read as data. A webhook's secret is answered once. ${SPENDS}`,
    access: agentWrite("write", ["automations"], { irreversible: true }),
  })
    .input(createAutomationInput)
    .output(createdAutomationSchema),

  delete: workspaceProcedure({
    summary: "Delete an automation",
    description: "Deletes an automation for good; a run under way finishes. Maker or admin.",
    access: agentWrite("write", ["automations"], {
      destructive: true,
      idempotent: true,
      irreversible: true,
    }),
  })
    .input(automationRefInput)
    .output(z.object({ deleted: z.boolean() })),

  get: workspaceProcedure({
    summary: "Get an automation",
    description: "One automation, with its last 20 runs as jobs.",
    access: AGENT_READ,
  })
    .input(automationRefInput)
    .output(automationDetailSchema),

  list: workspaceProcedure({
    summary: "List automations",
    description: "The workspace's automations: trigger, prompt, status, maker, last run.",
    access: AGENT_READ,
  }).output(z.object({ automations: z.array(automationSchema) })),

  pause: workspaceProcedure({
    summary: "Pause an automation",
    description:
      "Pauses an automation until resumed; changes meanwhile aren't kept. Maker or admin.",
    access: agentWrite("write", ["automations"], { idempotent: true }),
  })
    .input(automationRefInput)
    .output(automationOutput),

  resume: workspaceProcedure({
    summary: "Resume an automation",
    description: `Resumes a paused automation. ${SPENDS}`,
    access: agentWrite("write", ["automations"], { idempotent: true, irreversible: true }),
  })
    .input(automationRefInput)
    .output(automationOutput),

  update: workspaceProcedure({
    summary: "Update an automation",
    description: `Changes an automation's name, prompt, trigger or MCP servers; what isn't given stays. A new webhook trigger's secret is answered once. Maker or admin. ${SPENDS}`,
    access: agentWrite("write", ["automations"], { irreversible: true }),
  })
    .input(updateAutomationInput)
    .output(createdAutomationSchema),
};
