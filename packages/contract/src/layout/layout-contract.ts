import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { activityIdsSchema } from "../activity/activity-schema";
import { workspaceBase } from "../base";
import {
  layoutSchema,
  layoutTargetInput,
  saveLayoutForEveryoneInput,
  updateLayoutInput,
} from "./layout-schema";

export const layoutContract = {
  get: workspaceBase
    .meta(
      openapi({
        description:
          "How a page's sections are arranged for the person you act for. Each slot lists its sections in order (id, title, options with attributes by slug, hidden and hiddenBy, optionsFrom: whose options apply); offered lists sections that can be added, optionsSchemas what each one's options take, diagnostics what a stored change no longer applies to.",
        summary: "Get a page layout",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        scope: "read",
      }),
    )
    .input(layoutTargetInput)
    .output(z.object({ layout: layoutSchema })),

  saveForEveryone: workspaceBase
    .meta(
      openapi({
        description:
          "Changes a page layout for everyone, only when asked to: promote makes the person's own changes to it everyone's (all, or those of the sections named), and ops hide, show, move, configure or reset sections in everyone's layout.",
        summary: "Save a page layout for everyone",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["layouts", "activity"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(saveLayoutForEveryoneInput)
    .output(z.object({ activityIds: activityIdsSchema, layout: layoutSchema })),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Changes a page layout for the person you act for only, the default for a change they ask for: ops hide, show, move, configure or reset sections, named by id as layouts_get lists them (a reset puts back everyone's layout). Options name attributes by slug.",
        summary: "Change a page layout",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["layouts", "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(updateLayoutInput)
    .output(z.object({ activityIds: activityIdsSchema, layout: layoutSchema })),
};
