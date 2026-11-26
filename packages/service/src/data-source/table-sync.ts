import { isDeepStrictEqual } from "node:util";

import type { DataSourceSync } from "@repo/contract/data-source/data-source-schema";
import type { FieldType } from "@repo/contract/field/field-schema";
import { newOptionColor } from "@repo/contract/field/field-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/field/select-options";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import { humanize, singularNoun } from "@repo/contract/text";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbTransaction } from "@repo/db/drizzle-client";
import { dataSources, fields as fieldTable, objects, views } from "@repo/db/drizzle-schema";

import { scheduleBackground } from "../background";
import { conflict, isUniqueViolation, notFound } from "../errors";
import type { FieldRow } from "../field/field-dto";
import { freeName, withSuffix } from "../names";
import { loadFieldRowsByObject, sameColumns } from "../object/metadata";
import {
  insertFieldRows,
  insertObjectRow,
  nextPositionOf,
  objectNamesOf,
} from "../object/metadata-store";
import type { ObjectRow } from "../object/object-dto";
import { designateKey } from "../object/object-key";
import type { IntrospectedColumnDetail, IntrospectedTableDetail } from "../postgres/source";
import { fieldTypeOf } from "../postgres/type-map";
import { prepareFirstObjects } from "../sample/sample-presets";
import type { DataSourceRow } from "./data-source-dto";
import { toSlug, uniqueSlug } from "./slugs";
import { openSource } from "./source-handle";
import type { SyncAttempt, SyncCandidate, SyncTrigger } from "./source-health";
import { isSyncDue, isSyncing, saveHealth, startSync } from "./source-health";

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
  plainType: FieldType;
}

interface ImportTable extends Omit<IntrospectedTableDetail, "columns"> {
  columns: ImportColumn[];
}

const tableKey = (schema: string, table: string) => `${schema}\u0000${table}`;

const objectTableKey = (object: ObjectRow) => tableKey(object.sourceSchema, object.sourceTable);

const tableSnapshot = async (source: DataSourceRow) => {
  const handle = await openSource(source);
  const { tables, truncated } = await handle.reader.introspect(source.schemas);

  return {
    tables: tables.map((table) => ({
      ...table,
      columns: table.columns.map((column) => ({
        ...column,
        plainType: column.fieldType === "record_reference" ? fieldTypeOf(column) : column.fieldType,
      })),
    })),
    truncated,
  };
};

const configOf = (column: ImportColumn, type: FieldType) => {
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

type FieldTyping = Pick<FieldRow, "config" | "type">;

type ObjectsByTable = ReadonlyMap<string, ObjectRow>;

const referenceOf = (column: ImportColumn, byTable: ObjectsByTable) => {
  const { references } = column;

  if (column.fieldType !== "record_reference" || references === null) {
    return null;
  }

  const target = byTable.get(tableKey(references.schema, references.table));

  if (!target || !sameColumns(target.keyColumns, [references.column])) {
    return null;
  }

  return {
    config: {
      reference: {
        columns: [column.name],
        targetColumns: [references.column],
        targetObjectId: target.id,
      },
    },
    type: "record_reference",
  } satisfies FieldTyping | null;
};

const labelColumnOf = (object: ObjectRow, columns: readonly ImportColumn[]) => {
  for (const name of LABEL_COLUMNS) {
    const match = columns.find((column) => column.name === name && !column.isArray);

    if (match) {
      return match;
    }
  }

  return (
    columns.find(
      (column) =>
        column.plainType === "text" && !isKeyColumn(object, column.name) && !column.isArray,
    ) ?? null
  );
};

const insertColumnFields = (
  tx: DbTransaction,
  object: ObjectRow,
  columns: readonly ImportColumn[],
  taken: { labels: Set<string>; slugs: Set<string> },
  startPosition: number,
  byTable: ObjectsByTable,
) =>
  insertFieldRows(
    tx,
    columns.map((column, index) => {
      const slug = uniqueSlug(toSlug(column.name, "field"), taken.slugs);
      taken.slugs.add(slug);
      const { name: label } = freeName(humanize(column.name), taken.labels, [column.name]);

      return {
        sourceColumn: column.name,
        description: column.comment,
        hasDefault: column.hasDefault,
        isArray: column.isArray,
        label,
        nullable: column.nullable,
        objectId: object.id,
        position: startPosition + index,
        readOnly: !column.isUpdatable,
        slug,
        sourceType: column.sourceType,
        workspaceId: object.workspaceId,
        ...(referenceOf(column, byTable) ?? {
          config: configOf(column, column.plainType),
          type: column.plainType,
        }),
      };
    }),
  );

const TABLE_FACTS = [
  "approxRows",
  "deleteGranted",
  "insertGranted",
  "missing",
  "relationKind",
  "updateGranted",
] as const satisfies readonly (keyof ObjectRow)[];

type TableFacts = Pick<ObjectRow, (typeof TABLE_FACTS)[number]>;

const tableFactsOf = (table: ImportTable) =>
  ({
    approxRows: table.approxRows,
    deleteGranted: table.privileges.delete,
    insertGranted: table.privileges.insert,
    missing: false,
    relationKind: table.kind,
    updateGranted: table.privileges.update,
  }) satisfies TableFacts;

const matchesTable = (object: ObjectRow, facts: TableFacts) =>
  TABLE_FACTS.every((fact) => object[fact] === facts[fact]);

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
    ...tableFactsOf(table),
    dataSourceId: source.id,
    description: table.comment,
    icon: table.kind === "table" || table.kind === "partitioned_table" ? "table" : "eye",
    labelPlural,
    labelSingular: withSuffix(singularNoun(base), suffix),
    position: taken.position,
    keyColumns: table.keyColumns,
    slug,
    sourceSchema: table.schema,
    sourceTable: table.name,
    workspaceId: source.workspaceId,
  });

  taken.position += 1;

  return object;
};

const insertTableFields = async (
  tx: DbTransaction,
  object: ObjectRow,
  table: ImportTable,
  byTable: ObjectsByTable,
) => {
  const labelColumn = labelColumnOf(object, table.columns);

  const columns = labelColumn
    ? [labelColumn, ...table.columns.filter((column) => column !== labelColumn)]
    : table.columns;

  const fields = await insertColumnFields(
    tx,
    object,
    columns,
    { labels: new Set(), slugs: new Set() },
    0,
    byTable,
  );

  const label = fields.find((row) => row.sourceColumn === labelColumn?.name);

  if (label) {
    await tx.update(objects).set({ labelFieldId: label.id }).where(eq(objects.id, object.id));
  }

  await tx.insert(views).values({
    createdByUserId: null,
    name: `All ${object.labelPlural.toLowerCase()}`,
    objectId: object.id,
    workspaceId: object.workspaceId,
  });
};

const lockObjectsOfSource = (tx: DbTransaction, workspaceId: string, sourceId: string) =>
  tx
    .select()
    .from(objects)
    .where(and(eq(objects.workspaceId, workspaceId), eq(objects.dataSourceId, sourceId)))
    .orderBy(asc(objects.position), asc(objects.createdAt))
    .for("no key update");

const RACE_TRIES = 3;

const inNamingTransaction = async <T>(
  work: (tx: DbTransaction) => Promise<T>,
  triesLeft = RACE_TRIES,
) => {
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

const syncedConfig = (row: FieldRow, column: ImportColumn, type: FieldType) => {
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

const ownTypeChangeOf = (row: FieldRow, column: ImportColumn) => {
  const plain = column.plainType;

  if (row.sourceType !== column.sourceType || row.isArray !== column.isArray) {
    return { config: syncedConfig(row, column, plain), type: plain };
  }

  if (row.type !== "select" && row.type !== "multi_select") {
    return null;
  }

  if (column.enumValues && column.enumValues.length > 0) {
    return { config: syncedConfig(row, column, row.type), type: row.type };
  }

  return plain === row.type ? null : { config: syncedConfig(row, column, plain), type: plain };
};

const derivedTypeOf = (row: FieldRow, column: ImportColumn, byTable: ObjectsByTable) => {
  const change = ownTypeChangeOf(row, column);
  const type = change?.type ?? row.type;

  if (type !== column.plainType && type !== "record_reference") {
    return change;
  }

  const reference = referenceOf(column, byTable);

  if (reference) {
    return reference;
  }

  return type === "record_reference"
    ? { config: syncedConfig(row, column, column.plainType), type: column.plainType }
    : change;
};

const typeChangeOf = (row: FieldRow, column: ImportColumn, byTable: ObjectsByTable) => {
  const change = derivedTypeOf(row, column, byTable);

  return change && row.config.ai
    ? { ...change, config: { ...change.config, ai: row.config.ai } }
    : change;
};

const matchesColumn = (row: FieldRow, column: ImportColumn) =>
  !row.missing &&
  row.hasDefault === column.hasDefault &&
  row.isArray === column.isArray &&
  row.nullable === column.nullable &&
  row.readOnly === !column.isUpdatable &&
  row.sourceType === column.sourceType;

const syncObjectRow = async (
  tx: DbTransaction,
  object: ObjectRow,
  table: ImportTable | undefined,
) => {
  if (!table) {
    if (!object.missing) {
      await tx.update(objects).set({ missing: true }).where(eq(objects.id, object.id));
    }

    return object;
  }

  const facts = tableFactsOf(table);

  if (!matchesTable(object, facts)) {
    await tx.update(objects).set(facts).where(eq(objects.id, object.id));
  }

  return object.keyColumns === null && table.keyColumns !== null
    ? await designateKey(tx, object, table.keyColumns)
    : object;
};

const syncFields = async (
  tx: DbTransaction,
  object: ObjectRow,
  fields: readonly FieldRow[],
  table: ImportTable | undefined,
  byTable: ObjectsByTable,
) => {
  const columns = new Map((table?.columns ?? []).map((column) => [column.name, column]));
  let missing = 0;

  for (const row of fields) {
    const column = columns.get(row.sourceColumn);

    if (!column) {
      if (!row.missing) {
        missing += 1;
        // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
        await tx.update(fieldTable).set({ missing: true }).where(eq(fieldTable.id, row.id));
      }

      continue;
    }

    const change = typeChangeOf(row, column, byTable);

    const retyped =
      change !== null &&
      (change.type !== row.type || !isDeepStrictEqual(change.config, row.config));

    if (retyped || !matchesColumn(row, column)) {
      // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
      await tx
        .update(fieldTable)
        .set({
          ...change,
          hasDefault: column.hasDefault,
          isArray: column.isArray,
          missing: false,
          nullable: column.nullable,
          readOnly: !column.isUpdatable,
          sourceType: column.sourceType,
        })
        .where(eq(fieldTable.id, row.id));
    }
  }

  if (!table) {
    return { added: 0, missing };
  }

  const known = new Set(fields.map((row) => row.sourceColumn));
  const added = table.columns.filter((column) => !known.has(column.name));
  await insertColumnFields(
    tx,
    object,
    added,
    {
      labels: new Set(fields.map((row) => row.labelKey)),
      slugs: new Set(fields.map((row) => row.slug)),
    },
    nextPositionOf(fields),
    byTable,
  );

  return { added: added.length, missing };
};

const NOTHING_FOUND: DataSourceSync = { added: 0, missing: 0, tables: 0 };

const syncDataSource = async (
  source: DataSourceRow,
  applies: (tx: DbTransaction) => Promise<boolean>,
) => {
  const snapshot = await tableSnapshot(source);

  const tables = new Map(
    snapshot.tables.map((table) => [tableKey(table.schema, table.name), table]),
  );

  const isRead = (object: ObjectRow) => !snapshot.truncated || tables.has(objectTableKey(object));

  return await inNamingTransaction(async (tx) => {
    if (!(await applies(tx))) {
      return NOTHING_FOUND;
    }

    const existing = await lockObjectsOfSource(tx, source.workspaceId, source.id);
    const synced: ObjectRow[] = [];

    for (const object of existing) {
      synced.push(
        isRead(object)
          ? // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
            await syncObjectRow(tx, object, tables.get(objectTableKey(object)))
          : object,
      );
    }

    const byTable = new Map(synced.map((object) => [objectTableKey(object), object]));
    const { labelPluralKeys, nextPosition, slugs } = await objectNamesOf(tx, source.workspaceId);
    const taken = { names: labelPluralKeys, position: nextPosition, slugs };
    const created: { object: ObjectRow; table: ImportTable }[] = [];

    for (const [key, table] of tables) {
      if (!byTable.has(key)) {
        // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
        const object = await insertTableObject(tx, source, table, taken);
        byTable.set(key, object);
        created.push({ object, table });
      }
    }

    const fieldsByObject = await loadFieldRowsByObject(
      tx,
      source.workspaceId,
      existing.map((object) => object.id),
    );

    let added = 0;
    let missing = 0;

    for (const object of synced.filter(isRead)) {
      // oxlint-disable-next-line no-await-in-loop -- each step depends on the one before
      const result = await syncFields(
        tx,
        object,
        fieldsByObject.get(object.id) ?? [],
        tables.get(objectTableKey(object)),
        byTable,
      );

      added += result.added;
      missing += result.missing;
    }

    for (const { object, table } of created) {
      // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
      await insertTableFields(tx, object, table, byTable);
    }

    if (existing.length === 0 && created.length > 0) {
      await prepareFirstObjects(tx, source);
    }

    return { added, missing, tables: created.length };
  });
};

const assertSameSource = async (tx: DbTransaction, source: DataSourceRow) => {
  const [stored] = await tx
    .select({ connectionVersion: dataSources.connectionVersion })
    .from(dataSources)
    .where(and(eq(dataSources.workspaceId, source.workspaceId), eq(dataSources.id, source.id)));

  if (!stored) {
    throw notFound("That data source was disconnected.");
  }

  if (stored.connectionVersion !== source.connectionVersion) {
    throw conflict(
      `The connection of "${source.name}" was changed while it synced: nothing was read from the old one.`,
    );
  }
};

/**
 * Syncs of one source commit one at a time, in the order they claimed. Each records its outcome
 * with the statement that locks the source's row, and only while no sync claimed after it has
 * committed (`saveHealth`). One that reads its tables slower than a later one is skipped, not
 * refused: its caller asked for the tables as they were then or later, and the later sync's are.
 * The outcome is its transaction's first statement, before any name is taken, so its tables and
 * its outcome commit together or not at all.
 */
export const syncUnderClaim = async ({ source, startedAt }: SyncAttempt) => {
  try {
    return await syncDataSource(source, async (tx) => {
      const recorded = await saveHealth(source, { kind: "synced", startedAt }, tx);

      if (!recorded) {
        await assertSameSource(tx, source);
      }

      return recorded;
    });
  } catch (error) {
    await saveHealth(source, { cause: error, kind: "syncFailed", startedAt });
    throw error;
  }
};

export const syncRecorded = async (source: DataSourceRow) => {
  const attempt = await startSync(source, "asked");

  if (attempt === null) {
    throw notFound("That data source was disconnected.");
  }

  return await syncUnderClaim(attempt);
};

const runAfterResponse = (attempt: SyncAttempt) => {
  scheduleBackground(async () => {
    await syncUnderClaim(attempt);
  }, `sync data source ${attempt.source.id}`);
};

/**
 * Claims the sync now and runs it after the response. True when a sync of the source is under way
 * as far as this call can tell (`isSyncing`, or the claim it went for was taken first): whoever
 * lists the objects is told, so nothing waits a guessed while for it.
 */
export const syncSoon = async (source: SyncCandidate, trigger: Exclude<SyncTrigger, "asked">) => {
  const attempt = await startSync(source, trigger);

  if (attempt === null) {
    return isSyncing(source) || isSyncDue(source, trigger);
  }

  runAfterResponse(attempt);

  return true;
};

/** A sync someone asked for and nobody waits on: claimed now, run after the response. */
export const syncAfterResponse = async (source: SyncCandidate) => {
  const attempt = await startSync(source, "asked");

  if (attempt !== null) {
    runAfterResponse(attempt);
  }
};
