/**
 * Importing a connected database's tables as CRM objects, and keeping them in sync. Nothing is
 * copied: an imported object is metadata over the customer's table — one column attribute per
 * column, typed from introspection, with keys, read-only flags, select options (enum labels,
 * `CHECK … IN` lists) and references (single-column foreign keys between imported tables).
 */
import { isDeepStrictEqual } from "node:util";

import type { AttributeConfig, AttributeType } from "@repo/contract/crm/attribute-schema";
import { selectOptionColorSchema } from "@repo/contract/crm/attribute-schema";
import type { ImportTablesInput } from "@repo/contract/data-source/data-source-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject } from "@repo/db/drizzle-schema";

import type { IntrospectedColumnDetail, IntrospectedTableDetail } from "../datasource/adapter";
import { mapAttributeType } from "../datasource/postgres/type-map";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { introspectDetail, tableKey } from "./data-sources";
import type { DbExecutor, DbTransaction } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toCrmObject } from "./dto";
import { badRequest, conflict, isUniqueViolation } from "./errors";
import { DEFAULT_CURRENCY } from "./field-types";
import { loadAttributeRowsByObject, requireDataSourceRef, sameColumns } from "./metadata";
import type { NewAttributeRow } from "./metadata-store";
import { insertAttributeRows, insertObjectRow, objectNamesOf } from "./metadata-store";
import { freeName, withSuffix } from "./names";
import { humanize, singularize, toSlug, uniqueSlug } from "./slugs";
import { insertDefaultView } from "./views";

/** Column names that make a good record label, best first. */
const LABEL_COLUMNS = [
  "name",
  "full_name",
  "display_name",
  "title",
  "company_name",
  "label",
  "subject",
  "email",
];
const OPTION_COLORS = selectOptionColorSchema.options.filter((color) => color !== "gray");

/** A column's type without its reference (references are linked in a second pass). */
const plainTypeOf = (column: IntrospectedColumnDetail): AttributeType =>
  column.attributeType === "record_reference"
    ? mapAttributeType({
        isArray: column.isArray,
        kind: column.kind,
        name: column.name,
        udt: column.pgType,
      })
    : column.attributeType;

const configOf = (column: IntrospectedColumnDetail, type: AttributeType): AttributeConfig => {
  if ((type === "select" || type === "multi_select") && column.enumValues) {
    return {
      options: column.enumValues.map((value, index) => ({
        color: OPTION_COLORS[index % OPTION_COLORS.length] ?? "gray",
        label: value,
        value,
      })),
    };
  }
  if (type === "currency") {
    return { currency: DEFAULT_CURRENCY };
  }
  return {};
};

const columnAttributeRow = (
  object: ObjectRow,
  column: IntrospectedColumnDetail,
  place: { label: string; position: number; slug: string },
): NewAttributeRow => {
  const type = plainTypeOf(column);
  const { label, position, slug } = place;
  return {
    columnName: column.name,
    config: configOf(column, type),
    description: column.comment,
    isArray: column.isArray,
    isNullable: column.isNullable,
    isPrimaryKey: column.isPrimaryKey,
    isReadOnly: !column.isUpdatable,
    label,
    objectId: object.id,
    organizationId: object.organizationId,
    pgType: column.pgType,
    position,
    slug,
    storage: "column",
    type,
  };
};

/** The attribute to show as a record's name: a well-known column, else the first text column. */
const labelAttributeOf = (attributes: readonly AttributeRow[]) => {
  for (const name of LABEL_COLUMNS) {
    const match = attributes.find((row) => row.columnName === name && !row.isArray);
    if (match) {
      return match;
    }
  }
  return attributes.find((row) => row.type === "text" && !row.isPrimaryKey && !row.isArray) ?? null;
};

/**
 * Inserts attribute rows for columns (positions continue after `startPosition`), each with a slug
 * and a label no field of the object has (`taken`): a column whose label another field has
 * ("Notes" for `notes`, beside a field "Notes" added in dataembed or a column `NOTES`) is labelled
 * with its column name too, "Notes (notes)".
 */
const insertColumnAttributes = (
  tx: DbTransaction,
  object: ObjectRow,
  columns: readonly IntrospectedColumnDetail[],
  taken: { labels: Set<string>; slugs: Set<string> },
  startPosition: number,
) =>
  insertAttributeRows(
    tx,
    columns.map((column, index) => {
      const slug = uniqueSlug(toSlug(column.name, "field"), taken.slugs);
      taken.slugs.add(slug);
      const { name: label } = freeName(humanize(column.name), taken.labels, [column.name]);
      return columnAttributeRow(object, column, { label, position: startPosition + index, slug });
    }),
  );

/**
 * Which record writes an imported relation takes: what the role may do, except on a foreign
 * table, which is read-only for record writes (postgres_fdw commits the remote side before the
 * local COMMIT, so a write whose COMMIT reply was lost can't be resolved from the database we
 * connect to). Its overlay values (AI and added fields) work as on any read-only relation.
 */
const writeFlagsOf = (table: IntrospectedTableDetail) => {
  const writable = table.kind !== "foreign_table";
  return {
    canDelete: writable && table.privileges.delete,
    canInsert: writable && table.privileges.insert,
    canUpdate: writable && table.privileges.update,
  };
};

/**
 * Imports one table as an object named after it ("Customers" for `customers`), or, when another
 * object of the workspace is called that, after it and its schema ("Customers (shop)"), else its
 * source too ("Customers (CRM)"), numbered past that.
 */
const importTable = async (
  tx: DbTransaction,
  source: DataSourceRow,
  table: IntrospectedTableDetail,
  taken: { names: Set<string>; position: number; slugs: Set<string> },
) => {
  const base = humanize(table.name);
  const { name: labelPlural, suffix } = freeName(base, taken.names, [table.schema, source.name]);
  const slug = uniqueSlug(toSlug(table.name, "object"), taken.slugs);
  taken.slugs.add(slug);
  const object = await insertObjectRow(tx, {
    approxRows: table.approxRows,
    ...writeFlagsOf(table),
    dataSourceId: source.id,
    description: table.comment,
    icon: table.kind === "table" || table.kind === "partitioned_table" ? "table" : "eye",
    labelPlural,
    labelSingular: withSuffix(singularize(base), suffix),
    organizationId: source.organizationId,
    origin: "introspected",
    position: taken.position,
    primaryKey: table.primaryKey,
    relationKind: table.kind,
    slug,
    sourceSchema: table.schema,
    sourceTable: table.name,
  });
  taken.position += 1;
  const attributes = await insertColumnAttributes(
    tx,
    object,
    table.columns,
    { labels: new Set(), slugs: new Set() },
    0,
  );
  const label = labelAttributeOf(attributes);
  if (label) {
    await tx
      .update(crmObject)
      .set({ labelAttributeId: label.id })
      .where(eq(crmObject.id, object.id));
  }
  await insertDefaultView(tx, {
    createdBy: null,
    labelPlural,
    objectId: object.id,
    organizationId: source.organizationId,
  });
  return { ...object, labelAttributeId: label?.id ?? null };
};

const importedObjectsOf = (executor: DbExecutor, organizationId: string, sourceId: string) =>
  executor
    .select()
    .from(crmObject)
    .where(and(eq(crmObject.organizationId, organizationId), eq(crmObject.dataSourceId, sourceId)));

/** Imported objects' attributes by object id, as `loadAttributeRowsByObject` reads them. */
type AttributesByObject = ReadonlyMap<string, AttributeRow[]>;

/**
 * Turns single-column foreign keys between imported tables into `record_reference` attributes,
 * when the foreign key targets the referenced object's key (a reference's value is a record id).
 * A foreign key to another unique column stays a plain value. Only attributes still carrying
 * their plain introspected type are upgraded.
 */
const linkReferences = async (
  tx: DbTransaction,
  objects: readonly ObjectRow[],
  tables: ReadonlyMap<string, IntrospectedTableDetail>,
  attributesByObject: AttributesByObject,
) => {
  const byTable = new Map(
    objects.map((object) => [tableKey(object.sourceSchema, object.sourceTable), object]),
  );
  for (const object of objects) {
    const table = tables.get(tableKey(object.sourceSchema, object.sourceTable));
    const references = (table?.columns ?? []).filter(
      (column) => column.attributeType === "record_reference" && column.references,
    );
    if (references.length === 0) {
      continue;
    }
    const attributes = attributesByObject.get(object.id) ?? [];
    for (const column of references) {
      const target = column.references
        ? byTable.get(tableKey(column.references.schema, column.references.table))
        : undefined;
      const row = attributes.find((candidate) => candidate.columnName === column.name);
      if (
        !target ||
        !row ||
        !column.references ||
        row.type !== plainTypeOf(column) ||
        !sameColumns(target.primaryKey, [column.references.column])
      ) {
        continue;
      }
      await tx
        .update(attribute)
        .set({
          config: {
            reference: {
              columns: [column.name],
              targetColumns: [column.references.column],
              targetObjectId: target.id,
            },
          },
          type: "record_reference",
        })
        .where(eq(attribute.id, row.id));
    }
  }
};

/** Whether the column still has a foreign key to `reference`'s target column on `target`. */
const stillReferences = (
  column: IntrospectedColumnDetail,
  target: ObjectRow,
  targetColumns: readonly string[],
) =>
  column.references !== null &&
  column.references.schema === target.sourceSchema &&
  column.references.table === target.sourceTable &&
  targetColumns.length === 1 &&
  column.references.column === targetColumns[0];

/**
 * Turns reference attributes that no longer qualify back into plain columns: their target object
 * is gone, their target columns aren't the target's key, or the foreign key was dropped
 * upstream. Columns missing from the table are left to drift handling. Each row it changes is
 * replaced in `attributesByObject`, so `linkReferences` sees it.
 */
const unlinkReferences = async (
  tx: DbTransaction,
  objects: readonly ObjectRow[],
  tables: ReadonlyMap<string, IntrospectedTableDetail>,
  attributesByObject: AttributesByObject,
) => {
  const byId = new Map(objects.map((object) => [object.id, object]));
  for (const object of objects) {
    const table = tables.get(tableKey(object.sourceSchema, object.sourceTable));
    const columns = new Map((table?.columns ?? []).map((column) => [column.name, column]));
    const attributes = attributesByObject.get(object.id) ?? [];
    for (const [index, row] of attributes.entries()) {
      const reference = row.type === "record_reference" ? row.config.reference : undefined;
      const column = row.columnName ? columns.get(row.columnName) : undefined;
      if (!reference || !column || row.storage !== "column") {
        continue;
      }
      const target = byId.get(reference.targetObjectId);
      if (
        target &&
        sameColumns(target.primaryKey, reference.targetColumns) &&
        stillReferences(column, target, reference.targetColumns)
      ) {
        continue;
      }
      const type = plainTypeOf(column);
      const config = configOf(column, type);
      await tx.update(attribute).set({ config, type }).where(eq(attribute.id, row.id));
      attributes[index] = { ...row, config, type };
    }
  }
};

/**
 * Re-checks the references between a source's imported objects against its tables: unlinks the
 * ones that no longer qualify, then links the foreign keys that do, reading the objects'
 * attributes once.
 */
const relinkReferences = async (
  tx: DbTransaction,
  organizationId: string,
  objects: readonly ObjectRow[],
  tables: ReadonlyMap<string, IntrospectedTableDetail>,
) => {
  const attributesByObject = await loadAttributeRowsByObject(
    tx,
    organizationId,
    objects.map((object) => object.id),
  );
  await unlinkReferences(tx, objects, tables, attributesByObject);
  await linkReferences(tx, objects, tables, attributesByObject);
};

/** Tries an import or sync gets in all when concurrent writers keep taking what it picked. */
const RACE_TRIES = 3;

/**
 * Runs an import's or a sync's `work` in a transaction of ours. It reads every name, slug and
 * table taken before it picks free ones, so a unique violation means a concurrent writer (a
 * create or rename of an object or field, another import) took one while it ran, and committed:
 * it is run again, reading them afresh, up to `RACE_TRIES` tries; then CONFLICT.
 */
const inNamingTransaction = async <T>(
  work: (tx: DbTransaction) => Promise<T>,
  triesLeft = RACE_TRIES,
): Promise<T> => {
  try {
    return await db.transaction(work);
  } catch (error) {
    if (!isUniqueViolation(error)) {
      throw error;
    }
    if (triesLeft <= 1) {
      throw conflict(
        "Objects or fields of this workspace kept changing while this ran: nothing was changed. Try again.",
      );
    }
    return await inNamingTransaction(work, triesLeft - 1);
  }
};

/** A connected source by id or name; BAD_REQUEST for the managed one. */
const requireConnectedSource = async (workspace: WorkspaceContext, ref: string) => {
  const source = await requireDataSourceRef(db, workspace.organizationId, ref);
  if (source.kind !== "postgres") {
    throw badRequest("The workspace database's objects are already in dataembed.");
  }
  return source;
};

/** Exposes tables of a connected database as objects (already-imported ones are returned as is). */
export const importTables = async (workspace: WorkspaceContext, input: ImportTablesInput) => {
  const source = await requireConnectedSource(workspace, input.dataSource);
  const snapshot = await introspectDetail(source);
  const tables = new Map(snapshot.map((table) => [tableKey(table.schema, table.name), table]));
  const requested = input.tables.map((ref) => {
    const table = tables.get(tableKey(ref.schema, ref.table));
    if (!table) {
      throw badRequest(
        `Table ${ref.schema}.${ref.table} wasn't found, or this database user can't see it.`,
      );
    }
    return table;
  });

  const objects = await inNamingTransaction(async (tx) => {
    const existing = await importedObjectsOf(tx, workspace.organizationId, source.id);
    const byTable = new Map(
      existing.map((object) => [tableKey(object.sourceSchema, object.sourceTable), object]),
    );
    const { nameKeys, nextPosition, slugs } = await objectNamesOf(tx, workspace.organizationId);
    const taken = { names: nameKeys, position: nextPosition, slugs };
    for (const table of requested) {
      const key = tableKey(table.schema, table.name);
      if (!byTable.has(key)) {
        byTable.set(key, await importTable(tx, source, table, taken));
      }
    }
    await relinkReferences(tx, workspace.organizationId, [...byTable.values()], tables);
    return requested.flatMap((table) => {
      const object = byTable.get(tableKey(table.schema, table.name));
      return object ? [object] : [];
    });
  });
  return { objects: objects.map((object) => toCrmObject(object, source)) };
};

/**
 * The config a column's attribute gets on sync: fresh from introspection (enum and CHECK
 * options, currency), keeping what the user set where it still applies — option labels and
 * colours by value, a currency code.
 */
const syncedConfig = (
  row: AttributeRow,
  column: IntrospectedColumnDetail,
  type: AttributeType,
): AttributeConfig => {
  const fresh = configOf(column, type);
  if (fresh.options) {
    const previous = new Map((row.config.options ?? []).map((option) => [option.value, option]));
    return {
      ...fresh,
      options: fresh.options.map((option) => {
        const kept = previous.get(option.value);
        return kept ? { ...option, color: kept.color, label: kept.label } : option;
      }),
    };
  }
  if (type === "currency" && row.config.currency) {
    return { currency: row.config.currency };
  }
  return fresh;
};

/**
 * The type and config a synced column attribute should have: recomputed when the column's type
 * changed upstream (references are re-linked afterwards), with options refreshed for enum and
 * CHECK columns either way. A select whose enum or CHECK list is gone upstream becomes the
 * column's plain type again, so values the database now accepts can be written. Null when
 * nothing changes.
 */
const typeChangeOf = (row: AttributeRow, column: IntrospectedColumnDetail) => {
  const plain = plainTypeOf(column);
  if (row.pgType !== column.pgType || row.isArray !== column.isArray) {
    return { config: syncedConfig(row, column, plain), type: plain };
  }
  if (row.type !== "select" && row.type !== "multi_select") {
    return null;
  }
  if (column.enumValues && column.enumValues.length > 0) {
    return { config: syncedConfig(row, column, row.type), type: row.type };
  }
  // No list upstream: the options came from one that was dropped (an array column that is a
  // multi-select by its own type keeps its options).
  return plain === row.type ? null : { config: syncedConfig(row, column, plain), type: plain };
};

/** Whether a column attribute already says what introspection says of its column. */
const matchesColumn = (row: AttributeRow, column: IntrospectedColumnDetail) =>
  row.drift === "ok" &&
  row.isArray === column.isArray &&
  row.isNullable === column.isNullable &&
  row.isReadOnly === !column.isUpdatable &&
  row.pgType === column.pgType;

/**
 * Brings one imported object's attributes (`attributes`, in display order) in line with its
 * table, writing only the rows that change; returns what changed.
 */
const syncObject = async (
  tx: DbTransaction,
  object: ObjectRow,
  attributes: readonly AttributeRow[],
  table: IntrospectedTableDetail | undefined,
) => {
  const columns = new Map((table?.columns ?? []).map((column) => [column.name, column]));
  let missing = 0;
  for (const row of attributes) {
    if (row.storage !== "column" || !row.columnName) {
      continue;
    }
    const column = columns.get(row.columnName);
    if (!column) {
      missing += 1;
      if (row.drift !== "missing") {
        await tx.update(attribute).set({ drift: "missing" }).where(eq(attribute.id, row.id));
      }
      continue;
    }
    const change = typeChangeOf(row, column);
    const retyped =
      change !== null &&
      (change.type !== row.type || !isDeepStrictEqual(change.config, row.config));
    if (retyped || !matchesColumn(row, column)) {
      await tx
        .update(attribute)
        .set({
          ...change,
          drift: "ok",
          isArray: column.isArray,
          isNullable: column.isNullable,
          isReadOnly: !column.isUpdatable,
          pgType: column.pgType,
        })
        .where(eq(attribute.id, row.id));
    }
  }
  if (!table) {
    return { added: 0, missing };
  }
  const known = new Set(attributes.map((row) => row.columnName));
  const added = table.columns.filter((column) => !known.has(column.name));
  await insertColumnAttributes(
    tx,
    object,
    added,
    {
      labels: new Set(attributes.map((row) => row.labelKey)),
      slugs: new Set(attributes.map((row) => row.slug)),
    },
    Math.max(-1, ...attributes.map((row) => row.position)) + 1,
  );
  await tx
    .update(crmObject)
    .set({
      approxRows: table.approxRows,
      ...writeFlagsOf(table),
      relationKind: table.kind,
    })
    .where(eq(crmObject.id, object.id));
  return { added: added.length, missing };
};

/**
 * Re-introspects a connected source: new columns become attributes, vanished ones are flagged
 * `drift: missing` (never deleted), changed column types re-type their attributes, and references
 * between imported tables are re-checked and linked.
 */
export const syncDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const source = await requireConnectedSource(workspace, ref);
  const snapshot = await introspectDetail(source);
  const tables = new Map(snapshot.map((table) => [tableKey(table.schema, table.name), table]));
  return await inNamingTransaction(async (tx) => {
    const objects = await importedObjectsOf(tx, workspace.organizationId, source.id);
    const attributesByObject = await loadAttributeRowsByObject(
      tx,
      workspace.organizationId,
      objects.map((object) => object.id),
    );
    let added = 0;
    let missing = 0;
    for (const object of objects) {
      const result = await syncObject(
        tx,
        object,
        attributesByObject.get(object.id) ?? [],
        tables.get(tableKey(object.sourceSchema, object.sourceTable)),
      );
      added += result.added;
      missing += result.missing;
    }
    // Read again: the sync re-typed attributes and added new columns' ones.
    await relinkReferences(tx, workspace.organizationId, objects, tables);
    return { added, missing };
  });
};
