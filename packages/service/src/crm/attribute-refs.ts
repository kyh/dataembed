/**
 * The words of a refused attribute reference in a contribution's options (a view type's, a
 * panel's): which fields it takes, and why the one it names isn't one of them.
 */
import type { AttributeRefField, RefResolution } from "@repo/contract/crm/attribute-ref";

import type { PluginRegistry } from "../plugins/registry";
import { registeredFieldType } from "../plugins/registry";
import type { AttributeRow } from "./dto";

/** What a reference takes, as people read it: "Select field", "Select or Multi-select field", "field". */
export const fieldKind = (types: readonly string[], registry?: PluginRegistry) => {
  const labels = types.map((type) => registeredFieldType(type, registry)?.label ?? type);
  return labels.length === 0 ? "field" : `${labels.join(" or ")} field`;
};

/** The slugs of the fields a reference may name ("stage, priority"), or "none". */
export const slugList = (attributes: readonly AttributeRow[]) =>
  attributes.length === 0 ? "none" : attributes.map((row) => row.slug).join(", ");

/**
 * Why a reference names no field it may, on `owner` (an object's plural label): none of its
 * fields is of a type the reference takes, the one it names is of another type, or it names none.
 */
export const attributeRefRefusal = (
  failure: Extract<RefResolution<AttributeRow>, { ok: false }>,
  field: Pick<AttributeRefField, "types"> | undefined,
  owner: string,
  registry?: PluginRegistry,
) => {
  const kind = fieldKind(field?.types ?? [], registry);
  if (failure.eligible.length === 0) {
    return `${owner} has no ${kind} for ${failure.key}: add one first.`;
  }
  const takes = `it takes a ${kind}: ${slugList(failure.eligible)}`;
  return failure.found
    ? `${failure.key}: ${failure.found.label} is a ${fieldKind([failure.found.type], registry)}; ${takes}.`
    : `${failure.key}: ${owner} has no field "${failure.name}"; ${takes}.`;
};
