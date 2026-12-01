import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
import {
  actionResultSchema,
  listActionsInput,
  pluginActionSummarySchema,
  runActionInput,
} from "./action-schema.ts";

export const actionContract = {
  list: workspaceBase
    .meta(
      openapi({
        description:
          "The plugin actions you can run with actions_run: for an object (on it, its records or a field), or without one the workspace-wide ones. Each has its target kind and its input's JSON Schema. Only on, ready plugins' actions that can run there are listed.",
        summary: "List plugin actions",
      }),
      access(AGENT_READ),
    )
    .input(listActionsInput)
    .output(z.object({ actions: z.array(pluginActionSummarySchema) })),

  run: workspaceBase
    .meta(
      openapi({
        description:
          "Runs a plugin action on what its target kind (actions_list) names: workspace → no target; object → target.object; records → target.object and target.recordIds (at least one); field → target.object and target.field. A target field its kind doesn't take is refused, not ignored, and a call the action can't work with is refused with what to fix. input follows the action's JSON Schema. It answers within 40 seconds with its result, or with the job it started for longer work (follow it with jobs_get). Actions may use paid AI or search services and may change records.",
        summary: "Run a plugin action",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: ["records", "jobs"],
        kind: "write",
        openWorld: true,
        scope: "write",
      }),
    )
    .input(runActionInput)
    .output(actionResultSchema),
};
