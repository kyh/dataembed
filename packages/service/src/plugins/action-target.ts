// Running an action needs the write scope, which reads too: whether an id exists is record data.
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { ActionTarget } from "@repo/contract/plugin/plugin-schema";
import { db } from "@repo/db/drizzle-client";
import type { ResolvedTarget } from "@repo/plugin-sdk/server";

import { assertCan } from "../crm/capabilities";
import { toAttribute, toCrmObject } from "../crm/dto";
import { badRequest } from "../crm/errors";
import { loadObjectSchema, resolveAttribute } from "../crm/metadata";
import { canonicalRecordIds } from "../crm/records";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { RegisteredAction } from "./registry";

const appliesToAttribute = (action: RegisteredAction, attribute: Attribute) =>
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
  for (const write of action.requires) {
    assertCan(object, write);
  }
  const attributes = schema.attributes.map((row) => toAttribute(row, object));
  let attribute: Attribute | null = null;
  if (target.attributeId) {
    attribute = resolveAttribute(object.labelPlural, attributes, target.attributeId);
    if (!appliesToAttribute(action, attribute)) {
      throw badRequest(`"${action.title}" doesn't apply to ${attribute.label}.`);
    }
  } else if (action.target === "attribute") {
    throw badRequest(`"${action.title}" runs on an attribute: pass target.attributeId.`);
  }
  const named = target.recordIds ?? [];
  return {
    attribute,
    attributes,
    object,
    recordIds: named.length > 0 ? await canonicalRecordIds(workspace, object.id, named) : [],
  };
};
