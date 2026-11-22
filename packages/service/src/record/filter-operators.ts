import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { FilterTarget } from "@repo/contract/crm/filter-conditions";
import { isOperatorAllowed, unknownOptions } from "@repo/contract/crm/filter-conditions";
import type { FilterCondition } from "@repo/contract/crm/filter-schema";
import { conditionOperatorsFor } from "@repo/contract/crm/filter-schema";
import { selectOptionList } from "@repo/contract/crm/select-options";

import { badRequest } from "../crm/errors";

/** A select takes option values: an option's label is no value. */
export const assertConditionAllowed = (
  target: FilterTarget & { label: string },
  variant: FilterVariant,
  condition: FilterCondition,
) => {
  if (!isOperatorAllowed(target, variant, condition)) {
    const operators = conditionOperatorsFor(target.type, variant, condition);

    throw badRequest(
      operators.length === 0
        ? `${target.label} isn't a json field, so it takes no path.`
        : `${target.label} can't be filtered with "${condition.operator}"${condition.path ? " on a path" : ""}. It takes: ${operators.join(", ")}.`,
    );
  }

  const unknown = unknownOptions(target, variant, condition);

  if (unknown.length > 0) {
    throw badRequest(
      `${target.label} has no option ${unknown.map((value) => `"${value}"`).join(", ")}. Filter by option values: ${selectOptionList(target.config)}.`,
    );
  }
};
