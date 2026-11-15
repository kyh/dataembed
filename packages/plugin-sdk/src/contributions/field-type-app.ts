// Only app code imports this: the grid binding reaches the data grid, a browser module, and the
// service compiles the manifest and server entries without the DOM library.
import type { ComponentType } from "react";

import type { CellOpts } from "@repo/datagrid/lib/data-grid-types";
import type { Attribute, AttributeConfigInput } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

import type { FieldSaveResult } from "./panels";

/** Built with `useReferenceLabels` (`@repo/plugin-sdk/app`), which reads and remembers the labels. */
export interface FieldValueContext {
  labelOf: (targetObjectId: string, recordId: string) => string;
  object: CrmObject;
  objects: ReadonlyMap<string, CrmObject>;
  /** Names a record a picker found, so a newly linked one shows its name before the refetch. */
  remember: (targetObjectId: string, recordId: string, label: string) => void;
}

export interface FieldCellProps {
  attribute: Attribute;
  context: FieldValueContext;
  /**
   * The cell's in-place edit while one is open; null outside a grid, on a field the viewer can't
   * write, and whenever no edit is open. Each call ends it, and a call after it ended (a stale
   * closure) writes nothing.
   */
  editing: { cancel: () => void; commit: (value: JsonValue) => void } | null;
  recordId: string;
  value: JsonValue;
}

/**
 * `value` may change while the editor holds a draft (a save landing, a teammate, an agent): the
 * editor keeps the draft.
 */
export interface FieldEditorProps extends Omit<FieldCellProps, "editing"> {
  onCommit: (value: JsonValue) => Promise<FieldSaveResult>;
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
   * Never given an empty value (the host shows ""). `viewer`: once hydrated, so the viewer's locale
   * and zone apply. Default: valueText.
   */
  format?: (attribute: Attribute, value: JsonValue, options: { viewer: boolean }) => string;
  grid: FieldGridBinding;
  /** Too long for one line: left out of compact rows, clamped on cards. */
  multiline?: true;
  /** First problem with a draft config, or null. Default: none. */
  validateConfig?: (config: AttributeConfigInput, context: { creating: boolean }) => string | null;
}
