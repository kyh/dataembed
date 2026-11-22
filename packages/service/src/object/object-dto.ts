import type { CrmObject } from "@repo/contract/object/object-schema";
import { toKeyColumns } from "@repo/contract/object/object-schema";
import type { objects } from "@repo/db/drizzle-schema";

import type { DataSourceRow } from "../data-source/data-source-dto";
import type { AttributeRow } from "../field/field-dto";
import { toAttribute } from "../field/field-dto";
import { takesColumnsOf, writeAccessOf } from "./capabilities";

export type ObjectRow = typeof objects.$inferSelect;

export const toCrmObject = (row: ObjectRow, source: Pick<DataSourceRow, "accessMode">) => {
  const object: CrmObject = {
    approxRows: row.approxRows,
    dataSourceId: row.dataSourceId,
    description: row.description,
    icon: row.icon,
    id: row.id,
    hidden: row.hidden,
    labelAttributeId: row.labelAttributeId,
    labelPlural: row.labelPlural,
    labelSingular: row.labelSingular,
    missing: row.missing,
    position: row.position,
    keyColumns: toKeyColumns(row.keyColumns ?? []),
    slug: row.slug,
    sourceSchema: row.sourceSchema,
    sourceTable: row.sourceTable,
    takesColumns: takesColumnsOf(row, source),
    writeAccess: writeAccessOf(row, source),
  };

  return object;
};

/** An object with its fields, each projected against it (`isPrimaryKey`, capabilities). */
export const toObjectSchema = (rows: {
  attributes: readonly AttributeRow[];
  dataSource: Pick<DataSourceRow, "accessMode">;
  object: ObjectRow;
}) => {
  const object = toCrmObject(rows.object, rows.dataSource);

  return { attributes: rows.attributes.map((row) => toAttribute(row, object)), object };
};
