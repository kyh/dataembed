/**
 * Resolves what an action runs on (`{ object, attributeId, recordIds }` from the caller) into the
 * `ResolvedTarget` plugins receive: the object and all its attributes, the attribute (which must
 * belong to the object and, for typed actions, be of a type the action applies to) and the
 * record ids — canonical ("01" → "1"), de-duplicated, NOT_FOUND for one with no record. Metadata
 * is read directly: running an action needs `plugins:run`, not `schema:read`. Naming records
 * needs `records:read` as well, since whether an id exists is record data (the plugin's own
 * record reads need it too).
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { ActionTarget } from "@repo/contract/plugin/plugin-schema";
import { db } from "@repo/db/drizzle-client";
import type { ResolvedTarget } from "@repo/plugin-sdk/server";

import { toAttribute, toCrmObject } from "../crm/dto";
import { badRequest } from "../crm/errors";
import { loadObjectSchema } from "../crm/metadata";
import { canonicalRecordIds } from "../crm/records";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope } from "../workspace/workspace-context";
import type { RegisteredAction } from "./registry";

/** For actions declaring attribute types: whether `attribute` is one of them. */
export const appliesToAttribute = (action: RegisteredAction, attribute: Attribute) =>
  action.attributeTypes.length === 0 || action.attributeTypes.includes(attribute.type);

export const resolveActionTarget = async (
  workspace: WorkspaceContext,
  action: RegisteredAction,
  target: ActionTarget,
): Promise<ResolvedTarget> => {
  if (action.target === "workspace") {
    return { attribute: null, attributes: [], object: null, recordIds: [] };
  }
  if (!target.object) {
    throw badRequest(`"${action.title}" runs on an object: pass target.object.`);
  }
  const schema = await loadObjectSchema(db, workspace.organizationId, target.object);
  const object = toCrmObject(schema.object, schema.dataSource);
  const attributes = schema.attributes.map(toAttribute);
  let attribute: Attribute | null = null;
  if (target.attributeId) {
    attribute = attributes.find((candidate) => candidate.id === target.attributeId) ?? null;
    if (!attribute) {
      throw badRequest(`${object.labelPlural} has no attribute ${target.attributeId}.`);
    }
    if (!appliesToAttribute(action, attribute)) {
      throw badRequest(`"${action.title}" doesn't apply to ${attribute.label}.`);
    }
  } else if (action.target === "attribute") {
    throw badRequest(`"${action.title}" runs on an attribute: pass target.attributeId.`);
  }
  const named = target.recordIds ?? [];
  if (named.length > 0) {
    assertScope(workspace, "records:read");
  }
  return {
    attribute,
    attributes,
    object,
    recordIds: named.length > 0 ? await canonicalRecordIds(workspace, object.id, named) : [],
  };
};
