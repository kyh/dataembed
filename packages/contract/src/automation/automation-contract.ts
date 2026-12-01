import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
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
  create: workspaceBase
    .meta(
      openapi({
        description: `Sets up an automation: the agent runs its prompt when an object's records change, on a schedule, or when its webhook is called. It acts as its maker (at most write scope), one run at a time; changes during a run wait for the next, and its own runs' changes wake nothing. Runs are told which records changed, use only the MCP servers named, and treat what they read as data. A webhook's secret is answered once. ${SPENDS}`,
        summary: "Create an automation",
      }),
      access({
        callers: "agents",
        invalidates: ["automations"],
        irreversible: true,
        kind: "write",
        scope: "write",
      }),
    )
    .input(createAutomationInput)
    .output(createdAutomationSchema),

  delete: workspaceBase
    .meta(
      openapi({
        description: "Deletes an automation for good; a run under way finishes. Maker or admin.",
        summary: "Delete an automation",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: ["automations"],
        irreversible: true,
        kind: "write",
        scope: "write",
      }),
    )
    .input(automationRefInput)
    .output(z.object({ deleted: z.boolean() })),

  get: workspaceBase
    .meta(
      openapi({
        description: "One automation, with its last 20 runs as jobs.",
        summary: "Get an automation",
      }),
      access(AGENT_READ),
    )
    .input(automationRefInput)
    .output(automationDetailSchema),

  list: workspaceBase
    .meta(
      openapi({
        description: "The workspace's automations: trigger, prompt, status, maker, last run.",
        summary: "List automations",
      }),
      access(AGENT_READ),
    )
    .output(z.object({ automations: z.array(automationSchema) })),

  pause: workspaceBase
    .meta(
      openapi({
        description:
          "Pauses an automation until resumed; changes meanwhile aren't kept. Maker or admin.",
        summary: "Pause an automation",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["automations"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(automationRefInput)
    .output(automationOutput),

  resume: workspaceBase
    .meta(
      openapi({
        description: `Resumes a paused automation. ${SPENDS}`,
        summary: "Resume an automation",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["automations"],
        irreversible: true,
        kind: "write",
        scope: "write",
      }),
    )
    .input(automationRefInput)
    .output(automationOutput),

  update: workspaceBase
    .meta(
      openapi({
        description: `Changes an automation's name, prompt, trigger or MCP servers; what isn't given stays. A new webhook trigger's secret is answered once. Maker or admin. ${SPENDS}`,
        summary: "Update an automation",
      }),
      access({
        callers: "agents",
        invalidates: ["automations"],
        irreversible: true,
        kind: "write",
        scope: "write",
      }),
    )
    .input(updateAutomationInput)
    .output(createdAutomationSchema),
};
