import { createHash } from "node:crypto";

import type { DataRecord, ListRecordsInput } from "@repo/contract/record/record-schema";

import type { FieldRow } from "../field/field-dto.ts";
import { requireKey } from "../object/object-key.ts";
import type { MatchedId, SourceRow } from "../postgres/source.ts";
import type { ReadingContext, WorkspaceContext } from "../workspace/workspace-context.ts";
import type { OpenedObject } from "./open-object.ts";
import {
  checkRecordId,
  liveFields,
  missingRecord,
  openObject,
  requestedFields,
  selectColumns,
  withRecordErrors,
} from "./open-object.ts";
import {
  bothFilters,
  groupConditionOf,
  pageAndCount,
  pageOf,
  selectRecords,
  sourceFilterOf,
  sourceSortsOf,
} from "./record-query.ts";
import {
  labelColumnOf,
  labelText,
  openReferenceTargets,
  referenceLabelsOf,
} from "./reference-labels.ts";

const DEFAULT_LIMIT = 50;

const keylessIds = (rows: readonly SourceRow[], offset: number) => {
  const seen = new Set<string>();

  return rows.map((row, index) => {
    const hash = createHash("sha256").update(JSON.stringify(row.values)).digest("base64url");
    const base = `~${hash.slice(0, 16)}`;
    const repeated = seen.has(base);
    seen.add(base);

    return offset === 0 && !repeated ? base : `${base}.${offset + index}`;
  });
};

export const toDataRecords = (
  opened: OpenedObject,
  rows: readonly SourceRow[],
  requested: readonly FieldRow[],
  offset = 0,
) => {
  const ids =
    opened.binding.keyColumns === null ? keylessIds(rows, offset) : rows.map((row) => row.id ?? "");

  const live = liveFields(requested);

  return rows.map((row, index) => ({
    id: ids[index] ?? "",
    values: Object.fromEntries(
      live.map((target) => [target.id, row.values[target.sourceColumn] ?? null]),
    ),
  })) satisfies DataRecord[];
};

type ListRecordsOptions = Omit<ListRecordsInput, "limit"> & { limit?: number };

export const listRecords = async (workspace: ReadingContext, input: ListRecordsOptions) => {
  const { opened, query, sorts } = await selectRecords(workspace, input);
  const requested = requestedFields(opened, input.fields);
  const targets = openReferenceTargets(opened, requested);

  if (input.group) {
    query.filter = bothFilters(
      query.filter,
      await sourceFilterOf(opened, groupConditionOf(opened, input.group)),
    );
  }

  const pageQuery = {
    cursor: input.cursor ?? null,
    limit: input.limit ?? DEFAULT_LIMIT,
    select: selectColumns(opened, requested),
    sorts: sourceSortsOf(opened, input.sorts ?? sorts),
  };

  const [page, total] =
    input.cursor === undefined
      ? await pageAndCount(opened, query, pageQuery)
      : [await pageOf(opened, query, pageQuery), null];

  const records = toDataRecords(opened, page.rows, requested, page.offset);

  return {
    nextCursor: page.nextCursor,
    records,
    referenceLabels: await referenceLabelsOf(opened, records, requested, targets),
    total,
  };
};

type StoredRow = SourceRow & { id: string };

const addMatches = (rows: Map<string, StoredRow>, matches: readonly MatchedId[]) => {
  for (const { requested, row } of matches) {
    if (row.id !== null && !rows.has(requested)) {
      rows.set(requested, { ...row, id: row.id });
    }
  }

  return rows;
};

export const lookUpRows = async (
  opened: OpenedObject,
  recordIds: readonly string[],
  select: readonly string[],
) => {
  const unique = [...new Set(recordIds)];
  const found = new Map<string, StoredRow>();

  if (unique.length === 0) {
    return found;
  }

  requireKey(opened.object);

  const rows = await withRecordErrors(
    opened,
    async () => await opened.handle.reader.getMany(opened.binding, unique, [...select]),
  );

  const byCanonical = new Map(rows.flatMap((row) => (row.id === null ? [] : [[row.id, row]])));

  const unmatched: string[] = [];

  for (const id of unique) {
    const row = byCanonical.get(id);

    if (row) {
      found.set(id, { ...row, id });
    } else {
      unmatched.push(id);
    }
  }

  if (unmatched.length === 0) {
    return found;
  }

  const matches = await withRecordErrors(
    opened,
    async () => await opened.handle.reader.matchIds(opened.binding, unmatched, [...select]),
  );

  return addMatches(found, matches);
};

export const requireRows = async (
  opened: OpenedObject,
  recordIds: readonly string[],
  select: readonly string[],
) => {
  const rows = await lookUpRows(opened, recordIds, select);

  return (recordId: string) => {
    const row = rows.get(recordId);

    if (!row) {
      throw missingRecord(opened, recordId);
    }

    return row;
  };
};

export const getRecord = async (
  workspace: ReadingContext,
  input: { fields?: readonly string[]; object: string; recordId: string },
) => {
  const opened = await openObject(workspace, input.object);
  const requested = requestedFields(opened, input.fields);
  const targets = openReferenceTargets(opened, requested);
  const rows = await lookUpRows(opened, [input.recordId], selectColumns(opened, requested));
  const [record] = toDataRecords(opened, [...rows.values()], requested);

  if (!record) {
    throw missingRecord(opened, input.recordId);
  }

  return { record, referenceLabels: await referenceLabelsOf(opened, [record], requested, targets) };
};

/**
 * What a change to `recordIds` would hit: each record's label (its id when it has none), and the
 * ids no record has.
 */
export const recordsNamed = async (
  workspace: WorkspaceContext,
  input: { object: string; recordIds: readonly string[] },
) => {
  const opened = await openObject(workspace, input.object);

  for (const recordId of input.recordIds) {
    checkRecordId(opened, recordId);
  }

  const labelColumn = labelColumnOf(opened);
  const rows = await lookUpRows(opened, input.recordIds, labelColumn === null ? [] : [labelColumn]);

  const unique = [...new Set(input.recordIds)];

  return {
    labels: unique.flatMap((recordId) => {
      const row = rows.get(recordId);

      if (!row) {
        return [];
      }

      return [(labelColumn === null ? null : labelText(row.values[labelColumn])) ?? row.id];
    }),
    missing: unique.filter((recordId) => !rows.has(recordId)),
  };
};

/** Checks no scope: whether an id exists is record data, so callers hold the read scope first. */
export const canonicalRecordIds = async (
  workspace: WorkspaceContext,
  object: string,
  recordIds: readonly string[],
) => {
  const opened = await openObject(workspace, object);

  for (const recordId of recordIds) {
    checkRecordId(opened, recordId);
  }

  const rowOf = await requireRows(opened, recordIds, []);

  return [...new Set(recordIds.map((recordId) => rowOf(recordId).id))];
};
