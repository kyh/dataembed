// Nothing is copied: an object is metadata over the customer's table, one attribute per column.
import { isDeepStrictEqual } from "node:util";

import type { AttributeConfig, AttributeType } from "@repo/contract/crm/attribute-schema";
import { newOptionColor } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/crm/select-options";
import type { DataSourceSync } from "@repo/contract/data-source/data-source-schema";
import { humanize } from "@repo/contract/text";
import { and, asc, eq, inArray, isNull, lt, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject, dataSource } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { scheduleBackground } from "../background";
import { postgresTypeMap } from "../datasource/type-map";
import type { IntrospectedColumnDetail, IntrospectedTableDetail } from "../datasource/source";
import type { DbTransaction } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { conflict, isUniqueViolation, toClientError } from "./errors";
import { loadAttributeRowsByObject, sameColumns } from "./metadata";
import type { NewAttributeRow } from "./metadata-store";
import { insertAttributeRows, insertObjectRow, objectNamesOf } from "./metadata-store";
import { freeName, withSuffix } from "./names";
import { singularize, toSlug, uniqueSlug } from "./slugs";
import { openSourceHandle } from "./source-handles";
import { insertDefaultView } from "./views";

/** How long a source's tables are taken as read: listing objects syncs a source read before. */
export const STALE_SYNC_MS = 5 * 60 * 1000;

/** The sync a vanished table's statement asks for is then already done, or under way. */
export const MISMATCH_RESYNC_MS = 30 * 1000;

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

interface ImportColumn extends IntrospectedColumnDetail {
  /** Its type without its reference (references are linked in a second pass). */
  plainType: AttributeType;
}

interface ImportTable extends Omit<IntrospectedTableDetail, "columns"> {
  columns: ImportColumn[];
}

export const tableKey = (schema: string, table: string) => `${schema}\u0000${table}`;

const tableSnapshot = async (source: DataSourceRow): Promise<ImportTable[]> => {
  const { attributeType } = postgresTypeMap;
  const tables = await openSourceHandle(source).reader.introspect(source.schemas);
  await db
    .update(dataSource)
    .set({ introspectedAt: new Date() })
    .where(eq(dataSource.id, source.id));
  return tables.map((table) => ({
    ...table,
    columns: table.columns.map((column) => ({
      ...column,
      plainType:
        column.attributeType === "record_reference"
          ? attributeType({
              isArray: column.isArray,
              kind: column.kind,
              name: column.name,
              sourceType: column.sourceType,
            })
          : column.attributeType,
    })),
  }));
};

const plainTypeOf = (column: ImportColumn): AttributeType => column.plainType;

const configOf = (column: ImportColumn, type: AttributeType): AttributeConfig => {
  if ((type === "select" || type === "multi_select") && column.enumValues) {
    return {
      options: column.enumValues.map((value, index) => ({
        color: newOptionColor(index),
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

/** Flagged by the object's key, not the table's: a column a keyed table's key gained isn't one. */
const columnAttributeRow = (
  object: ObjectRow,
  column: ImportColumn,
  place: { label: string; position: number; slug: string },
): NewAttributeRow => {
  const type = plainTypeOf(column);
  const { label, position, slug } = place;
  return {
    columnName: column.name,
    config: configOf(column, type),
    description: column.comment,
    hasDefault: column.hasDefault,
    isArray: column.isArray,
    isNullable: column.isNullable,
    isPrimaryKey: object.primaryKey?.includes(column.name) ?? false,
    isReadOnly: !column.isUpdatable,
    label,
    objectId: object.id,
    organizationId: object.organizationId,
    position,
    slug,
    sourceType: column.sourceType,
    type,
  };
};

const labelAttributeOf = (attributes: readonly AttributeRow[]) => {
  for (const name of LABEL_COLUMNS) {
    const match = attributes.find((row) => row.columnName === name && !row.isArray);
    if (match) {
      return match;
    }
  }
  return attributes.find((row) => row.type === "text" && !row.isPrimaryKey && !row.isArray) ?? null;
};

/** A column whose label another field has ("Notes" beside `notes`) is labelled "Notes (notes)". */
const insertColumnAttributes = (
  tx: DbTransaction,
  object: ObjectRow,
  columns: readonly ImportColumn[],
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

/** Foreign tables are read-only: postgres_fdw commits the remote side before the local COMMIT. */
const writeFlagsOf = (table: ImportTable) => {
  const writable = table.kind !== "foreign_table";
  return {
    canDelete: writable && table.privileges.delete,
    canInsert: writable && table.privileges.insert,
    canUpdate: writable && table.privileges.update,
  };
};

const insertTableObject = async (
  tx: DbTransaction,
  source: DataSourceRow,
  table: ImportTable,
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

/**
 * Before any attribute, as `setObjectKey` locks its object, and in `reorderObjects`' order, so an
 * overlapping sync or key designation waits its turn instead of deadlocking or working from a key
 * read before the other committed. No stronger than the sync's updates of them: a rename holding
 * an attribute logs its activity with a key share on the object, which must not wait for the sync.
 */
const lockObjectsOfSource = (tx: DbTransaction, organizationId: string, sourceId: string) =>
  tx
    .select()
    .from(crmObject)
    .where(and(eq(crmObject.organizationId, organizationId), eq(crmObject.dataSourceId, sourceId)))
    .orderBy(asc(crmObject.position), asc(crmObject.createdAt))
    .for("no key update");

type AttributesByObject = ReadonlyMap<string, AttributeRow[]>;

/** Only to the target's key (a reference's value is a record id); other foreign keys stay plain. */
const linkReferences = async (
  tx: DbTransaction,
  objects: readonly ObjectRow[],
  tables: ReadonlyMap<string, ImportTable>,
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

const stillReferences = (
  column: ImportColumn,
  target: ObjectRow,
  targetColumns: readonly string[],
) =>
  column.references !== null &&
  column.references.schema === target.sourceSchema &&
  column.references.table === target.sourceTable &&
  targetColumns.length === 1 &&
  column.references.column === targetColumns[0];

/** Columns missing from the table are left to drift handling. */
const unlinkReferences = async (
  tx: DbTransaction,
  objects: readonly ObjectRow[],
  tables: ReadonlyMap<string, ImportTable>,
  attributesByObject: AttributesByObject,
) => {
  const byId = new Map(objects.map((object) => [object.id, object]));
  for (const object of objects) {
    const table = tables.get(tableKey(object.sourceSchema, object.sourceTable));
    const columns = new Map((table?.columns ?? []).map((column) => [column.name, column]));
    const attributes = attributesByObject.get(object.id) ?? [];
    for (const [index, row] of attributes.entries()) {
      const reference = row.type === "record_reference" ? row.config.reference : undefined;
      const column = columns.get(row.columnName);
      if (!reference || !column) {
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

const relinkReferences = async (
  tx: DbTransaction,
  organizationId: string,
  objects: readonly ObjectRow[],
  tables: ReadonlyMap<string, ImportTable>,
) => {
  const attributesByObject = await loadAttributeRowsByObject(
    tx,
    organizationId,
    objects.map((object) => object.id),
  );
  await unlinkReferences(tx, objects, tables, attributesByObject);
  await linkReferences(tx, objects, tables, attributesByObject);
};

const RACE_TRIES = 3;

/** It reads every name taken before picking, so a unique violation means a concurrent writer won. */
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

/** Keeps what the user set where it still applies: option labels and colours by value, a currency. */
const syncedConfig = (
  row: AttributeRow,
  column: ImportColumn,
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

/** A select whose list is gone upstream becomes its plain type again, so new values can be written. */
const typeChangeOf = (row: AttributeRow, column: ImportColumn) => {
  const plain = plainTypeOf(column);
  if (row.sourceType !== column.sourceType || row.isArray !== column.isArray) {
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

const matchesColumn = (row: AttributeRow, column: ImportColumn) =>
  row.drift === "ok" &&
  row.hasDefault === column.hasDefault &&
  row.isArray === column.isArray &&
  row.isNullable === column.isNullable &&
  row.isReadOnly === !column.isUpdatable &&
  row.sourceType === column.sourceType;

/** Only while none is recorded: a key designated meanwhile (`setObjectKey`) stands. */
const recordFoundKey = async (tx: DbTransaction, object: ObjectRow, primaryKey: string[]) => {
  const [keyed] = await tx
    .update(crmObject)
    .set({ primaryKey })
    .where(and(eq(crmObject.id, object.id), isNull(crmObject.primaryKey)))
    .returning();
  if (!keyed) {
    return object;
  }
  await tx
    .update(attribute)
    .set({ isPrimaryKey: inArray(attribute.columnName, primaryKey) })
    .where(
      and(eq(attribute.organizationId, object.organizationId), eq(attribute.objectId, object.id)),
    );
  return keyed;
};

/**
 * A gone table's object is flagged `missing`, never deleted, and `ok` again once it's back. A key
 * the table gained is recorded on an object that has none; a recorded key never changes.
 */
const syncObject = async (
  tx: DbTransaction,
  object: ObjectRow,
  attributes: readonly AttributeRow[],
  table: ImportTable | undefined,
) => {
  const columns = new Map((table?.columns ?? []).map((column) => [column.name, column]));
  let missing = 0;
  for (const row of attributes) {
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
          hasDefault: column.hasDefault,
          isArray: column.isArray,
          isNullable: column.isNullable,
          isReadOnly: !column.isUpdatable,
          sourceType: column.sourceType,
        })
        .where(eq(attribute.id, row.id));
    }
  }
  if (!table) {
    if (object.drift !== "missing") {
      await tx.update(crmObject).set({ drift: "missing" }).where(eq(crmObject.id, object.id));
    }
    return { added: 0, missing, object };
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
      drift: "ok",
      relationKind: table.kind,
    })
    .where(eq(crmObject.id, object.id));
  const keyed =
    object.primaryKey === null && table.primaryKey !== null
      ? await recordFoundKey(tx, object, table.primaryKey)
      : object;
  return { added: added.length, missing, object: keyed };
};

export const syncDataSource = async (source: DataSourceRow): Promise<DataSourceSync> => {
  const snapshot = await tableSnapshot(source);
  const tables = new Map(snapshot.map((table) => [tableKey(table.schema, table.name), table]));
  return await inNamingTransaction(async (tx) => {
    const existing = await lockObjectsOfSource(tx, source.organizationId, source.id);
    const attributesByObject = await loadAttributeRowsByObject(
      tx,
      source.organizationId,
      existing.map((object) => object.id),
    );
    let added = 0;
    let missing = 0;
    const synced: ObjectRow[] = [];
    for (const object of existing) {
      const result = await syncObject(
        tx,
        object,
        attributesByObject.get(object.id) ?? [],
        tables.get(tableKey(object.sourceSchema, object.sourceTable)),
      );
      added += result.added;
      missing += result.missing;
      synced.push(result.object);
    }
    const known = new Set(
      existing.map((object) => tableKey(object.sourceSchema, object.sourceTable)),
    );
    const { nameKeys, nextPosition, slugs } = await objectNamesOf(tx, source.organizationId);
    const taken = { names: nameKeys, position: nextPosition, slugs };
    const created: ObjectRow[] = [];
    for (const table of snapshot) {
      if (!known.has(tableKey(table.schema, table.name))) {
        created.push(await insertTableObject(tx, source, table, taken));
      }
    }
    // Read again: the sync re-typed attributes and added new columns' and tables' ones.
    await relinkReferences(tx, source.organizationId, [...synced, ...created], tables);
    return { added, missing, tables: created.length };
  });
};

const syncFailureMessage = (cause: unknown) => {
  const failure = toClientError(cause);
  return failure instanceof ORPCError
    ? failure.message
    : "Its tables couldn't be read. Sync it to try again.";
};

export const syncRecorded = async (source: DataSourceRow): Promise<DataSourceSync> => {
  const recordOnSource = (outcome: Pick<DataSourceRow, "lastError" | "status">) =>
    db.update(dataSource).set(outcome).where(eq(dataSource.id, source.id));
  try {
    const sync = await syncDataSource(source);
    if (source.status === "error") {
      await recordOnSource({ lastError: null, status: "ok" });
    }
    return sync;
  } catch (error) {
    await recordOnSource({ lastError: syncFailureMessage(error), status: "error" });
    throw error;
  }
};

/** One conditional update, so of the requests that find it stale at once only one syncs it. */
const claimSync = async (
  source: Pick<DataSourceRow, "id" | "organizationId">,
  readBefore: Date,
) => {
  const [claimed] = await db
    .update(dataSource)
    .set({ introspectedAt: new Date() })
    .where(
      and(
        eq(dataSource.organizationId, source.organizationId),
        eq(dataSource.id, source.id),
        or(isNull(dataSource.introspectedAt), lt(dataSource.introspectedAt, readBefore)),
      ),
    )
    .returning();
  return claimed ?? null;
};

export const syncInBackground = (
  source: Pick<DataSourceRow, "id" | "organizationId">,
  readBefore: Date,
) => {
  scheduleBackground(async () => {
    const claimed = await claimSync(source, readBefore);
    if (claimed) {
      await syncRecorded(claimed);
    }
  }, `sync data source ${source.id}`);
};
