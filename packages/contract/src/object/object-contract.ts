import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { InvalidationTarget } from "../access.ts";
import { access, AGENT_READ } from "../access.ts";
import { activityIdsSchema } from "../activity/activity-schema.ts";
import { workspaceBase } from "../base.ts";
import {
  crmObjectSchema,
  objectDetailSchema,
  objectRefInput,
  objectSummarySchema,
  reorderObjectsInput,
  setObjectKeyInput,
  updateObjectInput,
} from "./object-schema.ts";
import { objectDiagramSchema, tableStructureSchema } from "./structure-schema.ts";

/** Record pages' layouts follow an object's fields too: `when`, and the fields options name. */
export const SCHEMA_READS = [
  "objects",
  "records",
  "layouts",
] as const satisfies readonly InvalidationTarget[];

const DRAWN_FOR_PEOPLE = "For the schema diagram: workspaces_describe has every table and field.";

export const objectContract = {
  diagram: workspaceBase
    .meta(
      openapi({
        description:
          "Every object with its fields, keys and references, as the schema diagram draws them.",
        summary: "Get the schema diagram",
      }),
      access({
        callers: "people",
        kind: "read",
        reason: DRAWN_FOR_PEOPLE,
      }),
    )
    .output(objectDiagramSchema),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "One object with every field (hidden ones too, flagged), its key (keyColumns; null: records only listed until objects_set_key) and table, which record writes it takes and, when one is refused, why (writeRefusal), and its saved views with their config (columns, filter, sorts) by field slug, as views_update takes it back.",
        summary: "Get an object",
      }),
      access(AGENT_READ),
    )
    .input(objectRefInput)
    .output(objectDetailSchema),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The objects in the workspace's order (objects_reorder): each one's slug, name and data source, whether it's hidden, whether its table is gone (missing) or keyless, and why its records can't be written (writeRefusal). syncing: a table sync runs; list again when it's gone. workspaces_describe (object) and objects_get have their fields.",
        summary: "List objects",
      }),
      access(AGENT_READ),
    )
    .output(z.object({ objects: z.array(objectSummarySchema), syncing: z.boolean() })),

  reorder: workspaceBase
    .meta(
      openapi({
        description:
          "Sets the order of the workspace's objects, which the sidebar, the home page and objects_list follow. Name every object once, in the new order.",
        summary: "Reorder objects",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["objects", "records.search", "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(reorderObjectsInput)
    .output(z.object({ activityIds: activityIdsSchema, ok: z.boolean() })),

  setKey: workspaceBase
    .meta(
      openapi({
        description:
          "Gives a table or view without a key one, so its records can be opened and changed: columns that are unique together and never empty in the live table, which is checked first. A key is set once: it can't be changed or removed after, so confirm the columns with the user first. Sending the key it already has changes nothing; another is refused.",
        summary: "Set an object's key",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: [...SCHEMA_READS, "actions.list"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(setObjectKeyInput)
    .output(z.object({ object: crmObjectSchema })),

  structure: workspaceBase
    .meta(
      openapi({
        description:
          "An object's table as its database defines it now: indexes, constraints (foreign keys with their targets, checks), triggers, row-level security and its policies, enum columns.",
        summary: "Get an object's table structure",
      }),
      access(AGENT_READ),
    )
    .input(objectRefInput)
    .output(tableStructureSchema),
  update: workspaceBase
    .meta(
      openapi({
        description:
          "Changes an object's labels, icon, description or labelField (the field that names its records). hidden hides the table from the sidebar, home page and command menu for everyone; it stays readable and writable. objects_set_key gives a table without a key one.",
        summary: "Update an object",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: [...SCHEMA_READS, "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(updateObjectInput)
    .output(z.object({ activityIds: activityIdsSchema, object: crmObjectSchema })),
};
