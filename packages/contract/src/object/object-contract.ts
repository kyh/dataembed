import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { ReadTarget } from "../access";
import { access, AGENT_READ } from "../access";
import { activityIdsSchema } from "../activity/activity-schema";
import { workspaceBase } from "../base";
import { attributeSchema } from "../crm/attribute-schema";
import { dataSourceRefInput } from "../data-source/data-source-schema";
import {
  attributeRefInput,
  crmObjectSchema,
  listedObjectSchema,
  objectRefInput,
  objectWithSchemaSchema,
  reorderAttributesInput,
  reorderObjectsInput,
  setObjectKeyInput,
  sourceTablesSchema,
  updateAttributeInput,
  updateObjectInput,
} from "./object-schema";
import { objectDiagramSchema, tableStructureSchema } from "./structure-schema";

/** Record pages' layouts follow an object's fields too: `when`, and the fields options name. */
export const SCHEMA_READS = [
  "objects",
  "records",
  "layouts",
] as const satisfies readonly ReadTarget[];

const DRAWN_FOR_PEOPLE =
  "For the SQL console and the schema diagram: workspace_describe has every table and field.";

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
          "One object with every field (hidden ones too, flagged), its key (primaryKey; null: records only listed until objects_set_key) and table, which record writes it takes and, when one is refused, why (writeRefusal), and its saved views with their config (columns, filter, sorts) by field slug, as views_update takes it back.",
        summary: "Get an object",
      }),
      access(AGENT_READ),
    )
    .input(objectRefInput)
    .output(objectWithSchemaSchema),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The objects in the workspace's order (objects_reorder): each one's slug, name and data source, whether it's hidden, whether its table is gone (missing) or keyless, and why its records can't be written (writeRefusal). syncing: a table sync runs; list again when it's gone. workspace_describe (object) and objects_get have their fields.",
        summary: "List objects",
      }),
      access(AGENT_READ),
    )
    .output(z.object({ objects: z.array(listedObjectSchema), syncing: z.boolean() })),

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
        invalidates: [...SCHEMA_READS, "plugins.listActions"],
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

  tables: workspaceBase
    .meta(
      openapi({
        description:
          "A data source's tables as SQL names them: each object's schema, table and the columns still in it, hidden ones included, and the schema an unqualified table name is read from.",
        summary: "List a data source's tables",
      }),
      access({
        callers: "people",
        kind: "read",
        reason: DRAWN_FOR_PEOPLE,
      }),
    )
    .input(dataSourceRefInput)
    .output(sourceTablesSchema),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Changes an object's labels, icon, description or labelAttribute (the field that names its records). isHidden hides the table from the sidebar, home page and command menu for everyone; it stays readable and writable. objects_set_key gives a table without a key one.",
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

export const attributeContract = {
  delete: workspaceBase
    .meta(
      openapi({
        description:
          "Deletes a field whose column is gone from its table (missing in objects_get), and its settings for good: confirm with the user first. A column that comes back returns as a new field. A key field, or one whose column is still there, is refused: hide it with attributes_update (isHidden).",
        summary: "Delete a missing field",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: ["objects", "records.get", "records.related", "layouts"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(attributeRefInput)
    .output(z.object({ deleted: z.boolean() })),

  reorder: workspaceBase
    .meta(
      openapi({
        description:
          "Sets the order of an object's fields in the app. Name every field of the object, in the new order.",
        summary: "Reorder an object's fields",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["objects.get", "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(reorderAttributesInput)
    .output(z.object({ activityIds: activityIdsSchema, ok: z.boolean() })),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Renames, describes, hides (isHidden) or reconfigures a field. config is merged into the stored config: give only what changes ({ ai: { prompt } } keeps an AI field's other settings; a list such as options replaces the whole list).",
        summary: "Update a field",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: [...SCHEMA_READS, "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(updateAttributeInput)
    .output(z.object({ activityIds: activityIdsSchema, attribute: attributeSchema })),
};
