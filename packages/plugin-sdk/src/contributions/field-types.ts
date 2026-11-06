/**
 * Field types: declared in the manifest (`contributes.fieldTypes`), bound on the server
 * (`api.fieldTypes.bind`: config normalizing and value validation) and in the app
 * (`definePluginApp(manifest, { fieldTypes })`: grid cell, editor, config form, plain text).
 */
import type { ComponentType } from "react";
import type { z } from "zod";

import type { CellOpts } from "@repo/datagrid/lib/data-grid-types";
import type {
  Attribute,
  AttributeConfig,
  AttributeConfigInput,
  FilterVariant,
} from "@repo/contract/crm/attribute-schema";
import type { ManagedDdlType } from "@repo/contract/crm/field-type-schema";
import type { CellMeta, JsonValue } from "@repo/contract/crm/value-schema";
import type { IconName } from "@repo/contract/icon";
import type { CrmObject } from "@repo/contract/object/object-schema";

export type FieldStorage =
  /** Always stored in dataembed. */
  | "overlay"
  /**
   * A column where dataembed makes columns (managed objects), else overlay; `only`: never overlay
   * (references need a column and its foreign key).
   */
  | { column: ManagedDdlType; only?: true };

export interface FieldTypeContribution {
  /** An action of this plugin that computes one cell (unknown_action). */
  cellAction?: string;
  /** Schema of `config.plugin` (non-core types). */
  config?: z.ZodObject;
  description: string;
  filterVariant: FilterVariant;
  icon: IconName;
  /** Core: the type id itself ("text"). Others: local; full id "<pluginId>/<id>". */
  id: string;
  label: string;
  /** Offered when a person adds a field (default true; json is import-only). */
  offered?: boolean;
  /** Records sort by it when its values are a live column (default true). Overlay values never sort. */
  sortable?: boolean;
  /** Column storage: core plugins only (core_only). */
  storage: FieldStorage;
}

/** Server-only behaviour; every member optional, but each declared type is bound once (unbound_contribution). */
export interface FieldTypeServerBinding {
  /** A written "" is a value (text types), not a clear. */
  blankIsValue?: true;
  /**
   * Normalizes attribute.config after attributeConfigSchema parsed it (defaults, refusals).
   * Default: `{ plugin }` parsed with `config`.
   */
  config?: z.ZodType<AttributeConfig>;
  /** Validates one written non-null value from the field's config; its output is stored. Default: any JSON. */
  value?: (config: AttributeConfig) => z.ZodType<JsonValue>;
}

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
  /** Plain text of a value; `viewer`: once hydrated, the viewer's locale and zone. Default: valueText. */
  format?: (attribute: Attribute, value: JsonValue, options: { viewer: boolean }) => string;
  grid: FieldGridBinding;
  /** Too long for one line: left out of compact rows, clamped on cards. */
  multiline?: true;
  /** First problem with a draft config, or null. Default: the declared config's first issue on `plugin`. */
  validateConfig?: (config: AttributeConfigInput, context: { creating: boolean }) => string | null;
}
