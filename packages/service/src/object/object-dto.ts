import type { Scope } from "@repo/contract/access";
import type { DataObject } from "@repo/contract/object/object-schema";
import { toKeyColumns } from "@repo/contract/object/object-schema";
import type { objects } from "@repo/db/drizzle-schema";

import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { toField } from "../field/field-dto.ts";
import { forCaller, writeAccessOf } from "./capabilities.ts";

export type ObjectRow = typeof objects.$inferSelect;

export const toDataObject = (row: ObjectRow, source: Pick<DataSourceRow, "accessMode">) => {
  const object: DataObject = {
    approxRecords: row.approxRows,
    dataSourceId: row.dataSourceId,
    description: row.description,
    icon: row.icon,
    id: row.id,
    hidden: row.hidden,
    labelFieldId: row.labelFieldId,
    labelPlural: row.labelPlural,
    labelSingular: row.labelSingular,
    missing: row.missing,
    position: row.position,
    keyColumns: toKeyColumns(row.keyColumns ?? []),
    slug: row.slug,
    sourceSchema: row.sourceSchema,
    sourceTable: row.sourceTable,
    writeAccess: writeAccessOf(row, source),
  };

  return object;
};

interface ObjectSchemaRows {
  dataSource: Pick<DataSourceRow, "accessMode">;
  fields: readonly FieldRow[];
  object: ObjectRow;
}

/** An object with its fields, each projected against it (`isPrimaryKey`, capabilities). */
export const toObjectSchema = (rows: ObjectSchemaRows) => {
  const object = toDataObject(rows.object, rows.dataSource);

  return { fields: rows.fields.map((row) => toField(row, object)), object };
};

/** As the caller may write it: no record write for a read-scope caller, its fields included. */
export const toCallerObjectSchema = (caller: { scope: Scope }, rows: ObjectSchemaRows) => {
  const object = forCaller(caller, toDataObject(rows.object, rows.dataSource));

  return { fields: rows.fields.map((row) => toField(row, object)), object };
};
