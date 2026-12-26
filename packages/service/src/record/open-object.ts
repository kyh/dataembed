import { ORPCError } from "@orpc/server";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { db } from "@repo/db/drizzle-client";

import { assertTablePresent } from "../data-source/drift.ts";
import { openSource } from "../data-source/source-handle.ts";
import type { ColumnField } from "../errors.ts";
import { notFound, toClientError } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import type { ObjectSchemaRows } from "../object/metadata.ts";
import { bindingOf, loadObjectSchema, resolveField, resolveFields } from "../object/metadata.ts";
import type { ObjectRow } from "../object/object-dto.ts";
import { toDataObject } from "../object/object-dto.ts";
import { requireKey } from "../object/object-key.ts";
import { DataSourceError } from "../postgres/errors.ts";
import type { SourceHandle } from "../postgres/handle.ts";
import { assertWritableRecordId, decodeRecordId } from "../postgres/record-id.ts";
import type { ObjectBinding } from "../postgres/source.ts";
import type { ReadingContext } from "../workspace/workspace-context.ts";

export interface OpenedObject<Reader extends ReadingContext = ReadingContext> {
  fieldOf: ColumnField;
  fields: FieldRow[];
  binding: ObjectBinding;
  byId: ReadonlyMap<string, FieldRow>;
  dto: DataObject;
  handle: SourceHandle;
  label: FieldRow | null;
  object: ObjectRow;
  workspace: Reader;
}

const openFromRows: <Reader extends ReadingContext>(
  workspace: Reader,
  rows: ObjectSchemaRows,
) => Promise<OpenedObject<Reader>> = async (workspace, { fields, dataSource: source, object }) => {
  const byColumn = new Map(fields.map((row) => [row.sourceColumn, row]));
  const byId = new Map(fields.map((row) => [row.id, row]));

  return {
    fieldOf: (columnName) => byColumn.get(columnName) ?? null,
    fields,
    binding: bindingOf(object, fields),
    byId,
    dto: toDataObject(object, source),
    handle: await openSource(source),
    label: object.labelFieldId === null ? null : (byId.get(object.labelFieldId) ?? null),
    object,
    workspace,
  };
};

export const openPresentFromRows = async <Reader extends ReadingContext>(
  workspace: Reader,
  rows: ObjectSchemaRows,
) => {
  assertTablePresent(rows);

  return await openFromRows(workspace, rows);
};

/** Every record operation opens its object here: a gone table is refused before its source opens. */
export const openObject = async <Reader extends ReadingContext>(workspace: Reader, ref: string) =>
  await openPresentFromRows(workspace, await loadObjectSchema(db, workspace.workspaceId, ref));

const loadObject = async (workspace: ReadingContext, ref: string) =>
  await openFromRows(workspace, await loadObjectSchema(db, workspace.workspaceId, ref));

export type OpenReached = (objectId: string) => Promise<OpenedObject>;

export const reachedObjects: (opened: OpenedObject) => OpenReached = (opened) => {
  const openings = new Map([[opened.object.id, Promise.resolve(opened)]]);

  return async (objectId) => {
    const opening = openings.get(objectId) ?? loadObject(opened.workspace, objectId);
    openings.set(objectId, opening);

    return await opening;
  };
};

export const checkRecordId = (opened: OpenedObject, recordId: string) => {
  try {
    decodeRecordId(recordId, requireKey(opened.object).length);
    assertWritableRecordId(recordId);
  } catch (error) {
    throw toClientError(error);
  }
};

export const liveFields = (rows: readonly FieldRow[]) => rows.filter(hasLiveColumn);

export const requireField = (opened: OpenedObject, ref: string) =>
  resolveField(opened.object.labelPlural, opened.fields, ref);

export const requestedFields = (opened: OpenedObject, refs: readonly string[] | undefined) => {
  if (!refs) {
    return liveFields(opened.fields);
  }

  const named = resolveFields(opened.object.labelPlural, opened.fields, refs);
  const { label } = opened;

  return liveFields(label && !named.includes(label) ? [...named, label] : named);
};

export const selectColumns = (opened: OpenedObject, rows: readonly FieldRow[]) => [
  ...new Set([
    ...(opened.binding.keyColumns ?? []),
    ...liveFields(rows).map((row) => row.sourceColumn),
  ]),
];

export const missingRecord = (opened: OpenedObject, recordId: string) =>
  notFound(`No ${opened.object.labelSingular.toLowerCase()} with id ${recordId}.`);

const recordErrorOf = (opened: OpenedObject, cause: unknown) => {
  if (!(cause instanceof DataSourceError)) {
    return cause;
  }

  if (cause.conflict) {
    const { id, repeated } = cause.conflict;

    return new ORPCError("CONFLICT", {
      cause,
      message: repeated
        ? `Two of the ${opened.object.labelPlural.toLowerCase()} name id ${id}.`
        : `A ${opened.object.labelSingular.toLowerCase()} with id ${id} already exists.`,
    });
  }

  return cause.missingRecordId === null ? cause : missingRecord(opened, cause.missingRecordId);
};

export const clientErrorOf = (opened: OpenedObject, cause: unknown) =>
  toClientError(recordErrorOf(opened, cause), opened.fieldOf);

export const withRecordErrors = async <T>(opened: OpenedObject, work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    throw clientErrorOf(opened, error);
  }
};
