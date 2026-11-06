/**
 * Field types: declared in the manifest (`contributes.fieldTypes`) and bound on the server
 * (`api.fieldTypes.bind`: config normalizing and value validation). The app half (grid cell,
 * editor, config form, plain text) is `field-type-app.ts`, which only app code imports, so what
 * the manifest and server entries reach stays free of browser modules.
 */
import type { z } from "zod";

import type { AttributeConfig, FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { ManagedDdlType } from "@repo/contract/crm/field-type-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { IconName } from "@repo/contract/icon";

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
