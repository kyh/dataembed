import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { ReadTarget } from "../access";
import { access } from "../access";
import { workspaceBase } from "../base";
import { attributeSchema } from "../crm/attribute-schema";
import {
  attributeRefInput,
  crmObjectSchema,
  listedObjectSchema,
  objectRefInput,
  objectWithSchemaSchema,
  reorderAttributesInput,
  reorderObjectsInput,
  updateAttributeInput,
  updateObjectInput,
} from "./object-schema";

/**
 * An object's schema, and every read that shows its records by it. Record pages' layouts follow its
 * fields too: which sections apply (`when`) and the fields their options name.
 */
export const SCHEMA_READS = [
  "objects",
  "records.list",
  "records.get",
  "records.related",
  "layouts",
] as const satisfies readonly ReadTarget[];

export const objectContract = {
  get: workspaceBase
    .meta(
      openapi({
        description:
          "One object with every attribute (hidden ones too, flagged), its key and table, and its saved views with their config (columns, filter, sorts) by attribute slug, as views_update takes it back.",
        summary: "Get an object",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .input(objectRefInput)
    .output(objectWithSchemaSchema),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The objects in the workspace's order (objects_reorder), with their labels, data source, row estimate, how many fields show (visibleFieldCount), whether an admin hid them (isHidden) or their table is gone (missing), and what their records allow (create, update, delete); for an agent each object's slug, name and data source. workspace_describe (object) and objects_get have their attributes.",
        summary: "List objects",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .output(z.object({ objects: z.array(listedObjectSchema) })),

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
        invalidates: ["objects"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(reorderObjectsInput)
    .output(z.object({ ok: z.boolean() })),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Changes an object's labels, icon, description or labelAttribute (the attribute that names its records). primaryKey gives a table or view without a key one so its records can be opened and changed. isHidden hides the table from the sidebar, the home page and the command menu, for everyone: it stays readable and writable. Only owners and admins set primaryKey or isHidden.",
        summary: "Update an object",
      }),
      access({
        callers: "agents",
        idempotent: true,
        // The activity names records by their object's label.
        invalidates: [...SCHEMA_READS, "records.activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(updateObjectInput)
    .output(z.object({ object: crmObjectSchema })),
};

export const attributeContract = {
  delete: workspaceBase
    .meta(
      openapi({
        description:
          "Deletes an attribute: its column stays in the table, untouched, and data_sources_sync adds it back (hide it with attributes_update to keep it out of the way). Its settings can't be restored: confirm with the user first.",
        summary: "Delete an attribute",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        // Not record lists: an open grid may filter or sort by the field until the schema read
        // again drops it from the grid's query, and its list, read before that, would be refused.
        // Their rows only keep a value no column shows.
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
          "Sets the order of an object's attributes in the app. Name every attribute of the object, in the new order.",
        summary: "Reorder an object's attributes",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["objects.get"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(reorderAttributesInput)
    .output(z.object({ ok: z.boolean() })),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Renames, describes, hides (isHidden) or reconfigures an attribute. config is merged into the stored config: give only what changes ({ plugin: { prompt } } keeps an AI field's other settings; a list such as options replaces the whole list).",
        summary: "Update an attribute",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: SCHEMA_READS,
        kind: "write",
        scope: "write",
      }),
    )
    .input(updateAttributeInput)
    .output(z.object({ attribute: attributeSchema })),
};
