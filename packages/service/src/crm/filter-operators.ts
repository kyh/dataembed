/**
 * The record service's refusal of a filter condition an attribute doesn't take (which ones it
 * takes is the contract's `filter-conditions.ts`, shared with saved views and the grid's draft).
 */
import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { FilterTarget } from "@repo/contract/crm/filter-conditions";
import { isOperatorAllowed, unknownOptions } from "@repo/contract/crm/filter-conditions";
import type { FilterCondition } from "@repo/contract/crm/filter-schema";
import { operatorsFor } from "@repo/contract/crm/filter-schema";
import { selectOptionList } from "@repo/contract/crm/select-options";

import { badRequest } from "./errors";

/**
 * BAD_REQUEST unless the attribute takes the condition, saying what it takes instead: its
 * operators, or a select's option values (an option's label is no value).
 */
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
