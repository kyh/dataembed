import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { protectedBase } from "../base";
import type { Attribute } from "../crm/attribute-schema";
import type { CrmObject, ObjectWithSchema } from "./object-schema";
import {
  attributeIdInput,
  createAttributeInput,
  createObjectInput,
  objectIdInput,
  objectRefInput,
  reorderInput,
  updateAttributeInput,
  updateObjectInput,
} from "./object-schema";

export const objectContract = {
  create: protectedBase
    .meta(
      openapi({
        description:
          "Creates a custom object on the workspace's managed data source (a new table with an id and timestamps).",
        summary: "Create an object",
      }),
    )
    .input(createObjectInput)
    .output(type<ObjectWithSchema>()),

  delete: protectedBase
    .meta(
      openapi({
        description:
          "Deletes an object. Managed objects drop their table; imported objects only stop being exposed.",
        summary: "Delete an object",
      }),
    )
    .input(objectIdInput)
    .output(type<{ deleted: boolean }>()),

  get: protectedBase
    .meta(
      openapi({
        description: "Returns an object with its attributes and saved views.",
        summary: "Get an object",
      }),
    )
    .input(objectRefInput)
    .output(type<ObjectWithSchema>()),

  list: protectedBase
    .meta(openapi({ summary: "List objects" }))
    .output(type<{ objects: CrmObject[] }>()),

  reorder: protectedBase
    .meta(openapi({ summary: "Reorder objects in the sidebar" }))
    .input(reorderInput)
    .output(type<{ ok: boolean }>()),

  update: protectedBase
    .meta(openapi({ summary: "Update an object" }))
    .input(updateObjectInput)
    .output(type<{ object: CrmObject }>()),
};

export const attributeContract = {
  create: protectedBase
    .meta(
      openapi({
        description:
          "Adds an attribute. Managed objects get a real column; connected databases get an overlay attribute stored in dataembed.",
        summary: "Create an attribute",
      }),
    )
    .input(createAttributeInput)
    .output(type<{ attribute: Attribute }>()),

  delete: protectedBase
    .meta(
      openapi({
        description:
          "Deletes an attribute. Managed columns are dropped; connected columns are only hidden from dataembed.",
        summary: "Delete an attribute",
      }),
    )
    .input(attributeIdInput)
    .output(type<{ deleted: boolean }>()),

  reorder: protectedBase
    .meta(openapi({ summary: "Reorder an object's attributes" }))
    .input(reorderInput)
    .output(type<{ ok: boolean }>()),

  update: protectedBase
    .meta(openapi({ summary: "Update an attribute" }))
    .input(updateAttributeInput)
    .output(type<{ attribute: Attribute }>()),
};
