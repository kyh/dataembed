/**
 * The core types' app half, one binding per declared id (the compiler holds the set to the
 * manifest's): the grid cell each edits in and its width, the record page's editor, the field
 * editor's settings form and its check, and plain text.
 */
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
import {
  CurrencyEditor,
  DateEditor,
  EmailEditor,
  JsonEditor,
  LongTextEditor,
  NumberEditor,
  PhoneEditor,
  TextEditor,
  TimestampEditor,
  UrlEditor,
} from "./inline-input";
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
    Editor: CurrencyEditor,
    format: formatCurrency,
    grid: { builtin: currencyCell, defaultWidth: 140 },
    validateConfig: validatePartsConfig,
  },
  date: { Editor: DateEditor, format: formatDate, grid: { builtin: dateCell, defaultWidth: 140 } },
  email: { Editor: EmailEditor, grid: { builtin: shortTextCell, defaultWidth: 180 } },
  json: {
    Editor: JsonEditor,
    grid: { builtin: longTextCell, codec: jsonCodec, defaultWidth: 260 },
    multiline: true,
  },
  long_text: {
    Editor: LongTextEditor,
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
    Editor: NumberEditor,
    format: formatNumber,
    grid: { builtin: numberCell, defaultWidth: 140 },
  },
  phone: { Editor: PhoneEditor, grid: { builtin: shortTextCell, defaultWidth: 180 } },
  rating: {
    ConfigForm: RatingConfig,
    Editor: NumberEditor,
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
  text: { Editor: TextEditor, grid: { builtin: shortTextCell, defaultWidth: 180 } },
  timestamp: {
    Editor: TimestampEditor,
    format: formatTimestamp,
    grid: { builtin: timestampCell, defaultWidth: 180 },
  },
  url: { Editor: UrlEditor, grid: { builtin: urlCell, defaultWidth: 180 } },
} satisfies { readonly [I in LocalIdsOf<typeof manifest, "fieldTypes">]: FieldTypeAppBinding };
