import type { z } from "zod";

import type { AttributeConfig, FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { DdlColumnType } from "@repo/contract/crm/field-type-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { IconName } from "@repo/contract/icon";

export interface FieldStorage {
  /** What a new field of the type is added as (`schema.change`). */
  column: DdlColumnType;
  /** Its values are the column alone, never stored in dataembed (a reference: column and FK). */
  only?: true;
}

export interface FieldTypeContribution {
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
  /** Records sort by it while its column is live (default true). */
  sortable?: boolean;
  storage: FieldStorage;
}

/** Server-only behaviour; every member optional, but each declared type is bound once (unbound_contribution). */
export interface FieldTypeServerBinding {
  /** A written "" is a value (text types), not a clear. */
  blankIsValue?: true;
  /** Normalizes the parsed attribute.config (defaults, refusals); default: `{ plugin }` by `config`. */
  config?: z.ZodType<AttributeConfig>;
  /** Validates one written non-null value from the field's config; its output is stored. Default: any JSON. */
  value?: (config: AttributeConfig) => z.ZodType<JsonValue>;
}
