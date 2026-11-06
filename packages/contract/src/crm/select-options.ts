/**
 * Defaults and option text the field types and the record service share: a currency field's
 * currency and a rating's maximum when its config names none, and a select's options as agents
 * and refusals read them.
 */
import { listSome } from "../text";
import type { AttributeConfig, SelectOption } from "./attribute-schema";

/** The currency a currency attribute has unless its config names one. */
export const DEFAULT_CURRENCY = "USD";

/** The highest rating a rating attribute takes unless its config names one. */
export const DEFAULT_RATING_MAX = 5;

/** How many options a message lists before "and n more". */
const OPTIONS_LISTED = 10;

/** An option as agents see it: `value (Label)`, or the value alone when it is its own label. */
export const selectOptionText = (option: SelectOption) =>
  option.label === option.value ? option.value : `${option.value} (${option.label})`;

/** The accepted values, for messages ("lead (Lead), qualified (Qualified), and 12 more"). */
export const selectOptionList = (config: AttributeConfig) =>
  listSome((config.options ?? []).map(selectOptionText), OPTIONS_LISTED);
