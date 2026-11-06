import { oc, type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import type { Attribute } from "../crm/attribute-schema";
import type { CrmObject, ListedObject, ObjectWithSchema } from "./object-schema";
import {
  attributeRefInput,
  createAttributeInput,
  createObjectInput,
  objectRefInput,
  reorderAttributesInput,
  reorderObjectsInput,
  updateAttributeInput,
  updateObjectInput,
} from "./object-schema";

export const objectContract = {
  create: oc
    .meta(
      openapi({
        description:
          "Creates a custom object on the workspace's managed data source: a new table with an id, timestamps and a Name attribute. Add its fields with attributes_create.",
        summary: "Create an object",
      }),
      access({ callers: "agents", kind: "write", role: "member", scope: "schema:write" }),
    )
    .input(createObjectInput)
    .output(type<ObjectWithSchema>()),

  delete: oc
    .meta(
      openapi({
        description:
          "Deletes an object. A managed object's table is dropped with every record; an imported one only stops being shown (its table is untouched). It can't be undone: confirm with the user first.",
        summary: "Delete an object",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        kind: "write",
        role: "admin",
        scope: "schema:write",
      }),
    )
    .input(objectRefInput)
    .output(type<{ deleted: boolean }>()),

  get: oc
    .meta(
      openapi({
        description:
          "One object with every attribute (hidden ones too, flagged), its key and table, and its saved views with their config (columns, filter, sorts) by attribute slug, as views_update takes it back.",
        summary: "Get an object",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        role: "member",
        scope: "schema:read",
      }),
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
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        role: "member",
        scope: "schema:read",
      }),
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
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "schema:write",
      }),
    )
    .input(reorderObjectsInput)
    .output(type<{ ok: boolean }>()),

  update: oc
    .meta(
      openapi({
        description:
          "Changes an object's labels, icon, description or labelAttribute (the attribute that names its records). primaryKey gives a keyless imported table or view a key so its records can be opened and changed; only owners and admins set it.",
        summary: "Update an object",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "schema:write",
      }),
    )
    .input(updateObjectInput)
    .output(type<{ object: CrmObject }>()),
};

export const attributeContract = {
  create: oc
    .meta(
      openapi({
        description:
          "Adds an attribute (a field) to an object: a real column on managed objects, a field stored in dataembed on a connected database. A reference names the object it points at (config.reference.targetObject); a select lists its options. Its type is one of the core types (text, number, select, record_reference, …) or a plugin type (ai-enrich/ai), whose own config goes in config.plugin; plugins_list gives each with its config schema.",
        summary: "Create an attribute",
      }),
      access({ callers: "agents", kind: "write", role: "member", scope: "schema:write" }),
    )
    .input(createAttributeInput)
    .output(type<{ attribute: Attribute }>()),

  delete: oc
    .meta(
      openapi({
        description:
          "Deletes an attribute. A managed column is dropped with its values; a connected database's column only stops being shown. It can't be undone: confirm with the user first.",
        summary: "Delete an attribute",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        kind: "write",
        role: "admin",
        scope: "schema:write",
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
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "schema:write",
      }),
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
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "schema:write",
      }),
    )
    .input(updateAttributeInput)
    .output(type<{ attribute: Attribute }>()),
};
