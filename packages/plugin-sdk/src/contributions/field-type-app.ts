/**
 * A field type's app half, bound for each declared id through `definePluginApp`'s `fieldTypes`:
 * grid cell, editor, config form, plain text. Only app code imports it: its grid binding reaches
 * the data grid, a browser module, which the manifest and server entries must not (the service
 * compiles them without the DOM library).
 */
import type { ComponentType } from "react";

import type { CellOpts } from "@repo/datagrid/lib/data-grid-types";
import type { Attribute, AttributeConfigInput } from "@repo/contract/crm/attribute-schema";
import type { CellMeta, JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

export interface FieldValueContext {
  labelOf: (targetObjectId: string, recordId: string) => string;
  object: CrmObject;
  objects: ReadonlyMap<string, CrmObject>;
  rememberLabel: (targetObjectId: string, recordId: string, label: string) => void;
}

export interface FieldCellProps {
  attribute: Attribute;
  context: FieldValueContext;
  /** In a grid cell that edits in place (grid.editsInCell) and may be written; null elsewhere. */
  editing: {
    active: boolean;
    cancel: () => void;
    commit: (value: JsonValue, label?: string) => void;
  } | null;
  meta: CellMeta | null;
  onRun: (() => void) | null;
  recordId: string;
  value: JsonValue;
}

export interface FieldEditorProps extends Omit<FieldCellProps, "editing"> {
  onCommit: (value: JsonValue, label?: string) => void;
}

export interface FieldConfigFormProps {
  attribute: Attribute | null;
  attributes: readonly Attribute[];
  disabled: boolean;
  object: CrmObject;
  onChange: (next: AttributeConfigInput) => void;
  value: AttributeConfigInput;
}

export interface FieldGridBinding {
  builtin?: (attribute: Attribute) => CellOpts;
  codec?: {
    expected: { example: string; name: string };
    fromCell: (cell: JsonValue) => JsonValue | undefined;
    toCell: (value: JsonValue | undefined) => JsonValue;
  };
  defaultWidth: number;
  editsInCell?: true;
}

export interface FieldTypeAppBinding {
  Cell?: ComponentType<FieldCellProps>;
  ConfigForm?: ComponentType<FieldConfigFormProps>;
  Editor?: ComponentType<FieldEditorProps>;
  /**
   * Plain text of a value, never an empty one (null or ""): the host reads those as "" first.
   * `viewer`: once hydrated, the viewer's locale and zone. Default: valueText.
   */
  format?: (attribute: Attribute, value: JsonValue, options: { viewer: boolean }) => string;
  grid: FieldGridBinding;
  /** Too long for one line: left out of compact rows, clamped on cards. */
  multiline?: true;
  /** First problem with a draft config, or null. Default: the declared config's first issue on `plugin`. */
  validateConfig?: (config: AttributeConfigInput, context: { creating: boolean }) => string | null;
}
