import { oc, type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import type { Attribute } from "../crm/attribute-schema";
import type { CrmObject, ListedObject, ObjectWithSchema } from "./object-schema";
import {
  attributeRefInput,
  objectRefInput,
  reorderAttributesInput,
  reorderObjectsInput,
  updateAttributeInput,
  updateObjectInput,
} from "./object-schema";

export const objectContract = {
  get: oc
    .meta(
      openapi({
        description:
          "One object with every attribute (hidden ones too, flagged), its key and table, and its saved views with their config (columns, filter, sorts) by attribute slug, as views_update takes it back.",
        summary: "Get an object",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .input(objectRefInput)
    .output(type<ObjectWithSchema>()),

  list: oc
    .meta(
      openapi({
        description:
          "The objects in the workspace's order (objects_reorder), with their labels, data source, row estimate, how many fields show (visibleFieldCount) and what their records allow (create, update, delete); for an agent each object's slug, name and data source. workspace_describe (object) and objects_get have their attributes.",
        summary: "List objects",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .input(z.object({}))
    .output(type<{ objects: ListedObject[] }>()),

  reorder: oc
    .meta(
      openapi({
        description:
          "Sets the order of the workspace's objects, which the sidebar, the home page and objects_list follow. Name every object once, in the new order.",
        summary: "Reorder objects",
      }),
      access({ callers: "agents", idempotent: true, kind: "write", scope: "write" }),
    )
    .input(reorderObjectsInput)
    .output(type<{ ok: boolean }>()),

  update: oc
    .meta(
      openapi({
        description:
          "Changes an object's labels, icon, description or labelAttribute (the attribute that names its records). primaryKey gives a table or view without a key one so its records can be opened and changed; only owners and admins set it.",
        summary: "Update an object",
      }),
      access({ callers: "agents", idempotent: true, kind: "write", scope: "write" }),
    )
    .input(updateObjectInput)
    .output(type<{ object: CrmObject }>()),
};

export const attributeContract = {
  delete: oc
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
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(attributeRefInput)
    .output(type<{ deleted: boolean }>()),

  reorder: oc
    .meta(
      openapi({
        description:
          "Sets the order of an object's attributes in the app. Name every attribute of the object, in the new order.",
        summary: "Reorder an object's attributes",
      }),
      access({ callers: "agents", idempotent: true, kind: "write", scope: "write" }),
    )
    .input(reorderAttributesInput)
    .output(type<{ ok: boolean }>()),

  update: oc
    .meta(
      openapi({
        description:
          "Renames, describes, hides (isHidden) or reconfigures an attribute. config is merged into the stored config: give only what changes ({ plugin: { prompt } } keeps an AI field's other settings; a list such as options replaces the whole list).",
        summary: "Update an attribute",
      }),
      access({ callers: "agents", idempotent: true, kind: "write", scope: "write" }),
    )
    .input(updateAttributeInput)
    .output(type<{ attribute: Attribute }>()),
};
