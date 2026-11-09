import type { AttributeRefField, RefResolution } from "@repo/contract/crm/attribute-ref";

import type { PluginRegistry } from "../plugins/registry";
import { registeredFieldType } from "../plugins/registry";
import type { AttributeRow } from "./dto";

export const fieldKind = (types: readonly string[], registry?: PluginRegistry) => {
  const labels = types.map((type) => registeredFieldType(type, registry)?.label ?? type);
  return labels.length === 0 ? "field" : `${labels.join(" or ")} field`;
};

export const slugList = (attributes: readonly AttributeRow[]) =>
  attributes.length === 0 ? "none" : attributes.map((row) => row.slug).join(", ");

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
