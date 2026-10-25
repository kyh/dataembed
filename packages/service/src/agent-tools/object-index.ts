/**
 * An object's attributes indexed for agents, who refer to attributes by slug ("email"), by
 * label ("Email") or by id. Tools translate those references to the attribute ids the record
 * service speaks, and key results by slug.
 *
 * Opening an index reads the object's metadata without the `schema:read` scope: knowing an
 * object's field names is part of reading or writing its records, which the record service
 * itself checks (`records:read` / `records:write`).
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { db } from "@repo/db/drizzle-client";

import { toAttribute, toCrmObject } from "../crm/dto";
import { badRequest } from "../crm/errors";
import { loadObjectSchema } from "../crm/metadata";
import type { WorkspaceContext } from "../workspace/workspace-context";

/** How many attribute slugs an "unknown attribute" error lists. */
const LISTED_SLUGS = 40;

export interface ObjectIndex {
  attributes: readonly Attribute[];
  /** The attribute whose value names a record, if any. */
  labelAttribute: Attribute | null;
  object: CrmObject;
  /** The attribute a reference names (id, slug or label); BAD_REQUEST listing slugs otherwise. */
  resolve: (reference: string) => Attribute;
}

const normalize = (text: string) => text.trim().toLowerCase();

export const createObjectIndex = (
  object: CrmObject,
  attributes: readonly Attribute[],
): ObjectIndex => {
  const byKey = new Map<string, Attribute>();
  // Later entries never shadow earlier ones: ids, then slugs, then labels.
  for (const key of ["id", "slug", "label"] as const) {
    for (const attribute of attributes) {
      const name = key === "id" ? attribute.id : normalize(attribute[key]);
      if (!byKey.has(name)) {
        byKey.set(name, attribute);
      }
    }
  }
  const unknown = (reference: string) => {
    const slugs = attributes
      .filter((attribute) => !attribute.isHidden)
      .map((attribute) => attribute.slug);
    const listed = slugs.slice(0, LISTED_SLUGS).join(", ");
    const more = slugs.length > LISTED_SLUGS ? `, … (${slugs.length} in all)` : "";
    return badRequest(
      `${object.labelPlural} has no attribute "${reference}". Its attributes: ${listed}${more}.`,
    );
  };
  return {
    attributes,
    labelAttribute:
      attributes.find((attribute) => attribute.id === object.labelAttributeId) ?? null,
    object,
    resolve: (reference) => {
      const found = byKey.get(reference) ?? byKey.get(normalize(reference));
      if (!found) {
        throw unknown(reference);
      }
      return found;
    },
  };
};

/**
 * The index of one object (by id or slug, in any case) in the caller's workspace; NOT_FOUND
 * otherwise. Tools hand the record service `index.object.id`, never the agent's spelling.
 */
export const openObjectIndex = async (
  workspace: WorkspaceContext,
  reference: string,
): Promise<ObjectIndex> => {
  const schema = await loadObjectSchema(
    db,
    workspace.organizationId,
    reference.trim().toLowerCase(),
  );
  return createObjectIndex(
    toCrmObject(schema.object, schema.dataSource),
    schema.attributes.map(toAttribute),
  );
};
