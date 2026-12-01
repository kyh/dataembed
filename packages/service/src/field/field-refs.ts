import type { FieldRefOption, RefResolution } from "@repo/contract/field/field-ref";

import { slugList } from "../object/metadata.ts";
import type { FieldRow } from "./field-dto.ts";
import { registeredFieldType } from "./field-types.ts";

export const fieldKind = (types: readonly string[]) => {
  const labels = types.map((type) => registeredFieldType(type)?.label ?? type);

  return labels.length === 0 ? "field" : `${labels.join(" or ")} field`;
};

export const fieldRefRefusal = (
  failure: Extract<RefResolution<FieldRow>, { ok: false }>,
  ref: Pick<FieldRefOption, "types"> | undefined,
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
