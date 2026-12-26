import { z } from "zod";

import { agentWrite, VISITOR_READ } from "../access.ts";
import { activityIdsSchema } from "../activity/activity-schema.ts";
import { workspaceProcedure } from "../base.ts";
import {
  layoutSchema,
  layoutTargetInput,
  saveLayoutForEveryoneInput,
  updateLayoutInput,
} from "./layout-schema.ts";

export const layoutContract = {
  get: workspaceProcedure({
    summary: "Get a page layout",
    description:
      "How a page's sections are arranged for the person you act for. Each place lists its sections in order (id, title, options with fields by slug, hidden and hiddenBy, optionsFrom: whose options apply); offered lists sections that can be added, optionsSchemas what each one's options take, diagnostics what a stored change no longer applies to.",
    access: VISITOR_READ,
  })
    .input(layoutTargetInput)
    .output(z.object({ layout: layoutSchema })),

  saveForEveryone: workspaceProcedure({
    summary: "Save a page layout for everyone",
    description:
      "Changes a page layout for everyone, only when asked to: promote makes the person's own changes to it everyone's (all, or those of the sections named), and ops hide, show, move, configure or reset sections in everyone's layout.",
    access: agentWrite("admin", ["layouts", "activity"], { idempotent: true }),
  })
    .input(saveLayoutForEveryoneInput)
    .output(z.object({ activityIds: activityIdsSchema, layout: layoutSchema })),

  update: workspaceProcedure({
    summary: "Update a page layout",
    description:
      "Changes a page layout for the person you act for only, the default for a change they ask for: ops hide, show, move, configure or reset sections, named by id as layouts_get lists them (a reset puts back everyone's layout). Options name fields by slug.",
    access: agentWrite("write", ["layouts", "activity"], { forOneself: true, idempotent: true }),
  })
    .input(updateLayoutInput)
    .output(z.object({ activityIds: activityIdsSchema, layout: layoutSchema })),
};
