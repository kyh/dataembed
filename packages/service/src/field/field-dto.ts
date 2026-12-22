import type { DataObject } from "@repo/contract/object/object-schema";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import type { fields } from "@repo/db/drizzle-schema";

import { capabilitiesOf } from "../object/capabilities.ts";

export type FieldRow = typeof fields.$inferSelect;

export const toField = (row: FieldRow, object: DataObject) => ({
  ...capabilitiesOf(row, object),
  config: row.config,
  description: row.description,
  missing: row.missing,
  hasDefault: row.hasDefault,
  id: row.id,
  isArray: row.isArray,
  hidden: row.hidden,
  nullable: row.nullable,
  isPrimaryKey: isKeyColumn(object, row.sourceColumn),
  readOnly: row.readOnly,
  label: row.label,
  objectId: row.objectId,
  position: row.position,
  slug: row.slug,
  sourceColumn: row.sourceColumn,
  sourceType: row.sourceType,
  type: row.type,
});
