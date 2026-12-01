import type { FieldType } from "@repo/contract/field/field-schema";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";

import {
  CurrencyConfig,
  RatingConfig,
  ReferenceTargetConfig,
  SelectOptionsConfig,
} from "./config-forms.tsx";
import {
  formatCheckbox,
  formatCurrency,
  formatDate,
  formatMultiSelect,
  formatNumber,
  formatSelect,
  formatTimestamp,
} from "./format.ts";
import { CORE_FIELD_GRIDS } from "./grid.ts";
import { inlineEditor } from "./inline-input.tsx";
import { CheckboxEditor, MultiSelectEditor, SelectEditor } from "./option-editors.tsx";
import { ReferenceCell, ReferenceEditor } from "./reference.tsx";
import { validateOptionsConfig, validatePartsConfig, validateReferenceConfig } from "./validate.ts";

export const CORE_FIELD_BINDINGS = {
  checkbox: {
    Editor: CheckboxEditor,
    format: formatCheckbox,
    grid: CORE_FIELD_GRIDS.checkbox,
  },
  currency: {
    ConfigForm: CurrencyConfig,
    Editor: inlineEditor("currency"),
    format: formatCurrency,
    grid: CORE_FIELD_GRIDS.currency,
    validateConfig: validatePartsConfig,
  },
  date: {
    Editor: inlineEditor("date"),
    format: formatDate,
    grid: CORE_FIELD_GRIDS.date,
  },
  email: { Editor: inlineEditor("email"), grid: CORE_FIELD_GRIDS.email },
  json: {
    Editor: inlineEditor("json"),
    grid: CORE_FIELD_GRIDS.json,
    multiline: true,
  },
  long_text: {
    Editor: inlineEditor("long_text"),
    grid: CORE_FIELD_GRIDS.long_text,
    multiline: true,
  },
  multi_select: {
    ConfigForm: SelectOptionsConfig,
    Editor: MultiSelectEditor,
    format: formatMultiSelect,
    grid: CORE_FIELD_GRIDS.multi_select,
    validateConfig: validateOptionsConfig,
  },
  number: {
    Editor: inlineEditor("number"),
    format: formatNumber,
    grid: CORE_FIELD_GRIDS.number,
  },
  phone: { Editor: inlineEditor("phone"), grid: CORE_FIELD_GRIDS.phone },
  rating: {
    ConfigForm: RatingConfig,
    Editor: inlineEditor("rating"),
    format: formatNumber,
    grid: CORE_FIELD_GRIDS.rating,
    validateConfig: validatePartsConfig,
  },
  record_reference: {
    Cell: ReferenceCell,
    ConfigForm: ReferenceTargetConfig,
    Editor: ReferenceEditor,
    grid: CORE_FIELD_GRIDS.record_reference,
    validateConfig: validateReferenceConfig,
  },
  select: {
    ConfigForm: SelectOptionsConfig,
    Editor: SelectEditor,
    format: formatSelect,
    grid: CORE_FIELD_GRIDS.select,
    validateConfig: validateOptionsConfig,
  },
  text: { Editor: inlineEditor("text"), grid: CORE_FIELD_GRIDS.text },
  timestamp: {
    Editor: inlineEditor("timestamp"),
    format: formatTimestamp,
    grid: CORE_FIELD_GRIDS.timestamp,
  },
  url: { Editor: inlineEditor("url"), grid: CORE_FIELD_GRIDS.url },
} satisfies Record<FieldType, FieldTypeAppBinding>;
