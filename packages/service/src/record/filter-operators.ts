import type { FilterVariant } from "@repo/contract/field/field-schema";
import { selectOptionList } from "@repo/contract/field/select-options";
import type { FilterTarget } from "@repo/contract/filter/filter-conditions";
import { isOperatorAllowed, unknownOptions } from "@repo/contract/filter/filter-conditions";
import type { FilterCondition } from "@repo/contract/filter/filter-schema";
import { operatorsFor } from "@repo/contract/filter/filter-schema";

import { badRequest } from "../errors";

/** A select takes option values: an option's label is no value. */
export const assertConditionAllowed = (
  target: FilterTarget & { label: string },
  variant: FilterVariant,
  condition: FilterCondition,
) => {
  if (!isOperatorAllowed(target, variant, condition)) {
    throw badRequest(
      `${target.label} can't be filtered with "${condition.operator}". It takes: ${operatorsFor(target.type, variant).join(", ")}.`,
    );
  }

  const unknown = unknownOptions(target, variant, condition);

  if (unknown.length > 0) {
    throw badRequest(
      `${target.label} has no option ${unknown.map((value) => `"${value}"`).join(", ")}. Filter by option values: ${selectOptionList(target.config)}.`,
    );
  }
};
