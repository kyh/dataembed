/**
 * The core types' server half, bound for every declared id: how each normalizes its config and
 * validates a written value, and which keep a written "" as a value (text) rather than a clear.
 */
import type { CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import { CORE_ATTRIBUTE_TYPES } from "@repo/contract/crm/attribute-schema";
import type { FieldTypeServerBinding } from "@repo/plugin-sdk/contributions/field-types";
import { definePluginServer } from "@repo/plugin-sdk/server";

import { currencyConfig, optionsConfig, ratingConfig, referenceConfig } from "./config";
import { manifest } from "./manifest";
import {
  checkboxValue,
  currencyValue,
  dateValue,
  emailValue,
  jsonValue,
  longTextValue,
  multiSelectValue,
  numberFieldValue,
  phoneValue,
  ratingValue,
  referenceValue,
  selectValue,
  textValue,
  timestampValue,
  urlValue,
} from "./values";

export const SERVER_BINDINGS = {
  checkbox: { value: checkboxValue },
  currency: { config: currencyConfig, value: currencyValue },
  date: { value: dateValue },
  email: { value: emailValue },
  json: { value: jsonValue },
  long_text: { blankIsValue: true, value: longTextValue },
  multi_select: { config: optionsConfig, value: multiSelectValue },
  number: { value: numberFieldValue },
  phone: { value: phoneValue },
  rating: { config: ratingConfig, value: ratingValue },
  record_reference: { config: referenceConfig, value: referenceValue },
  select: { config: optionsConfig, value: selectValue },
  text: { blankIsValue: true, value: textValue },
  timestamp: { value: timestampValue },
  url: { value: urlValue },
} satisfies Record<CoreAttributeType, FieldTypeServerBinding>;

export default definePluginServer(manifest, (api) => {
  for (const type of CORE_ATTRIBUTE_TYPES) {
    api.fieldTypes.bind(type, SERVER_BINDINGS[type]);
  }
});
