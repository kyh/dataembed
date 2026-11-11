import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";
import type { LocalIdsOf } from "@repo/plugin-sdk/manifest";

import type { manifest } from "../manifest";
import {
  CurrencyConfig,
  RatingConfig,
  ReferenceTargetConfig,
  SelectOptionsConfig,
} from "./config-forms";
import {
  formatCheckbox,
  formatCurrency,
  formatDate,
  formatMultiSelect,
  formatNumber,
  formatSelect,
  formatTimestamp,
} from "./format";
import {
  checkboxCell,
  currencyCell,
  dateCell,
  jsonCodec,
  longTextCell,
  multiSelectCell,
  numberCell,
  ratingCell,
  selectCell,
  shortTextCell,
  timestampCell,
  urlCell,
} from "./grid";
import { inlineEditor } from "./inline-input";
import { CheckboxEditor, MultiSelectEditor, SelectEditor } from "./option-editors";
import { ReferenceCell, ReferenceEditor } from "./reference";
import { validateOptionsConfig, validatePartsConfig, validateReferenceConfig } from "./validate";

export const CORE_FIELD_BINDINGS = {
  checkbox: {
    Editor: CheckboxEditor,
    format: formatCheckbox,
    grid: { builtin: checkboxCell, defaultWidth: 110 },
  },
  currency: {
    ConfigForm: CurrencyConfig,
    Editor: inlineEditor("currency"),
    format: formatCurrency,
    grid: { builtin: currencyCell, defaultWidth: 140 },
    validateConfig: validatePartsConfig,
  },
  date: {
    Editor: inlineEditor("date"),
    format: formatDate,
    grid: { builtin: dateCell, defaultWidth: 140 },
  },
  email: { Editor: inlineEditor("email"), grid: { builtin: shortTextCell, defaultWidth: 180 } },
  json: {
    Editor: inlineEditor("json"),
    grid: { builtin: longTextCell, codec: jsonCodec, defaultWidth: 260 },
    multiline: true,
  },
  long_text: {
    Editor: inlineEditor("long_text"),
    grid: { builtin: longTextCell, defaultWidth: 260 },
    multiline: true,
  },
  multi_select: {
    ConfigForm: SelectOptionsConfig,
    Editor: MultiSelectEditor,
    format: formatMultiSelect,
    grid: { builtin: multiSelectCell, defaultWidth: 180 },
    validateConfig: validateOptionsConfig,
  },
  number: {
    Editor: inlineEditor("number"),
    format: formatNumber,
    grid: { builtin: numberCell, defaultWidth: 140 },
  },
  phone: { Editor: inlineEditor("phone"), grid: { builtin: shortTextCell, defaultWidth: 180 } },
  rating: {
    ConfigForm: RatingConfig,
    Editor: inlineEditor("rating"),
    format: formatNumber,
    grid: { builtin: ratingCell, defaultWidth: 110 },
    validateConfig: validatePartsConfig,
  },
  record_reference: {
    Cell: ReferenceCell,
    ConfigForm: ReferenceTargetConfig,
    Editor: ReferenceEditor,
    grid: { defaultWidth: 180, editsInCell: true },
    validateConfig: validateReferenceConfig,
  },
  select: {
    ConfigForm: SelectOptionsConfig,
    Editor: SelectEditor,
    format: formatSelect,
    grid: { builtin: selectCell, defaultWidth: 180 },
    validateConfig: validateOptionsConfig,
  },
  text: { Editor: inlineEditor("text"), grid: { builtin: shortTextCell, defaultWidth: 180 } },
  timestamp: {
    Editor: inlineEditor("timestamp"),
    format: formatTimestamp,
    grid: { builtin: timestampCell, defaultWidth: 180 },
  },
  url: { Editor: inlineEditor("url"), grid: { builtin: urlCell, defaultWidth: 180 } },
} satisfies { readonly [I in LocalIdsOf<typeof manifest, "fieldTypes">]: FieldTypeAppBinding };
