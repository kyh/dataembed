import { listSome } from "../text";
import type { AttributeConfig, SelectOption } from "./attribute-schema";

export const DEFAULT_CURRENCY = "USD";

export const DEFAULT_RATING_MAX = 5;

const OPTIONS_LISTED = 10;

export const selectOptionText = (option: SelectOption) =>
  option.label === option.value ? option.value : `${option.value} (${option.label})`;

export const selectOptionList = (config: AttributeConfig) =>
  listSome((config.options ?? []).map(selectOptionText), OPTIONS_LISTED);
