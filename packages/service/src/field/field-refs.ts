import type { AttributeRefOption, RefResolution } from "@repo/contract/field/field-ref";

import type { AttributeRow } from "./field-dto";
import { registeredFieldType } from "./field-types";
import { slugList } from "../object/metadata";

export const fieldKind = (types: readonly string[]) => {
  const labels = types.map((type) => registeredFieldType(type)?.label ?? type);

  return labels.length === 0 ? "field" : `${labels.join(" or ")} field`;
};

export const attributeRefRefusal = (
  failure: Extract<RefResolution<AttributeRow>, { ok: false }>,
  ref: Pick<AttributeRefOption, "types"> | undefined,
  owner: string,
) => {
  const kind = fieldKind(ref?.types ?? []);

  if (failure.eligible.length === 0) {
    return `${owner} has no ${kind} for ${failure.key}: add one first.`;
  }

  const takes = `it takes a ${kind}: ${slugList(failure.eligible)}`;

  return failure.found
    ? `${failure.key}: ${failure.found.label} is a ${fieldKind([failure.found.type])}; ${takes}.`
    : `${failure.key}: ${owner} has no field "${failure.name}"; ${takes}.`;
};
