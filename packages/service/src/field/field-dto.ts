import type { CrmObject } from "@repo/contract/object/object-schema";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import type { attribute } from "@repo/db/drizzle-schema";

import { capabilitiesOf } from "../object/capabilities";

export type AttributeRow = typeof attribute.$inferSelect;

export const toAttribute = (row: AttributeRow, object: CrmObject) => ({
  ...capabilitiesOf(row, object),
  columnName: row.columnName,
  config: row.config,
  description: row.description,
  missing: row.missing,
  hasDefault: row.hasDefault,
  id: row.id,
  isArray: row.isArray,
  hidden: row.hidden,
  nullable: row.nullable,
  isPrimaryKey: isKeyColumn(object, row.columnName),
  readOnly: row.readOnly,
  label: row.label,
  objectId: row.objectId,
  position: row.position,
  slug: row.slug,
  sourceType: row.sourceType,
  type: row.type,
});
