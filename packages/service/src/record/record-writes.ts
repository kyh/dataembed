import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { RecordChange } from "@repo/contract/activity/activity-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import { MAX_CREATE_RECORDS } from "@repo/contract/record/record-schema";
import type { JsonValue, Provenance } from "@repo/contract/value/value-schema";
import { sameJson } from "@repo/contract/value/value-text";
import { db } from "@repo/db/drizzle-client";

import type { NewRecordActivity } from "../activity/activity-log.ts";
import { insertActivityRow, logActivity } from "../activity/activity-log.ts";
import { liveColumnOf } from "../data-source/drift.ts";
import { badRequest, badValue, databaseUnavailable } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { definitionOf, parseFieldValue } from "../field/field-types.ts";
import type { WriteMode } from "../object/capabilities.ts";
import { assertCan, valueWriteRefusal } from "../object/capabilities.ts";
import { resolveKeyedFields } from "../object/metadata.ts";
import { requireKey } from "../object/object-key.ts";
import { isDatabaseUnavailable } from "../postgres/driver-error.ts";
import type { SourceRow } from "../postgres/source.ts";
import type { UpdatedRows } from "../postgres/writer.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import type { OpenedObject } from "./open-object.ts";
import { checkRecordId, openObject, selectColumns, withRecordErrors } from "./open-object.ts";
import { requireRows, toDataRecords } from "./record-reads.ts";
import { toStorableJson, toStorableProvenance } from "./storable-text.ts";
import type { WriteLogEntry } from "./write-failures.ts";
import { logWriteFailure, objectLogName } from "./write-failures.ts";

export interface ValueWrite {
  target: FieldRow;
  value: JsonValue;
}

export const columnValues = (writes: readonly ValueWrite[]) =>
  Object.fromEntries(writes.map(({ target, value }) => [target.sourceColumn, value]));

export const parseValues = (
  opened: OpenedObject,
  values: Readonly<Record<string, JsonValue>>,
  mode: WriteMode,
) =>
  resolveKeyedFields(opened.object.labelPlural, opened.fields, values).map(
    ({ field: target, value: raw }) => {
      liveColumnOf(opened, target);
      const refusal = valueWriteRefusal(target, opened.object, mode);

      if (refusal !== null) {
        throw badValue(target, refusal);
      }

      return { target, value: parseFieldValue(definitionOf(target), target, raw) };
    },
  );

const provenanceOf = (
  opened: OpenedObject,
  writes: readonly ValueWrite[],
  provenance: Readonly<Record<string, Provenance>> | undefined,
) => {
  const written = new Set(writes.map(({ target }) => target.id));

  const named = resolveKeyedFields(opened.object.labelPlural, opened.fields, provenance ?? {});

  return new Map(
    named.map(({ field: target, value }) => {
      if (!written.has(target.id)) {
        throw badValue(
          target,
          `The update names provenance for ${target.label} but doesn't write it: provenance describes a value written.`,
        );
      }

      return [target.id, toStorableProvenance(value)];
    }),
  ) satisfies Map<string, Provenance>;
};

const writeFailureOf = (write: WriteLogEntry, cause: unknown) => {
  if (cause instanceof ORPCError) {
    return cause;
  }

  if (isDatabaseUnavailable(cause)) {
    return databaseUnavailable(cause);
  }

  return new ORPCError("INTERNAL_SERVER_ERROR", {
    cause,
    message: `The write failed unexpectedly. Try again; if it keeps failing, report write ${write.id} (the server log has its details).`,
  });
};

export const loggedWrite = async <T>(
  kind: WriteLogEntry["kind"],
  workspace: WorkspaceContext,
  object: string,
  work: (opened: OpenedObject<WorkspaceContext>) => Promise<T>,
) => {
  const write: WriteLogEntry = { id: randomUUID(), kind, object };

  try {
    const opened = await openObject(workspace, object);
    write.object = objectLogName(opened.object);

    return await withRecordErrors(opened, async () => await work(opened));
  } catch (error) {
    const failure = writeFailureOf(write, error);
    logWriteFailure(write, failure);
    throw failure;
  }
};

/** From the COMMIT on the call never fails, since a retry would create the records twice. */
export const createRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; records: readonly { values: Readonly<Record<string, JsonValue>> }[] },
) =>
  await loggedWrite("create", workspace, input.object, async (opened) => {
    if (input.records.length === 0 || input.records.length > MAX_CREATE_RECORDS) {
      throw badRequest(`Create between 1 and ${MAX_CREATE_RECORDS} records at once.`);
    }

    assertCan(opened.dto, "create");
    const writes = input.records.map((record) => parseValues(opened, record.values, "create"));

    const inserted = await opened.handle.writer.insert(opened.binding, writes.map(columnValues));

    const created = inserted.flatMap((row, index) =>
      row.id === null ? [] : [{ id: row.id, values: row.values, writes: writes[index] ?? [] }],
    );

    const activityIds = await logActivity(
      opened.workspace,
      opened.object,
      created.map(({ id, values, writes: written }) => ({
        body: {
          changes: written.map(({ target }) => ({
            after: toStorableJson(values[target.sourceColumn] ?? null),
            fieldId: target.id,
          })),
          kind: "record_created",
        },
        recordId: id,
      })),
    );

    return { activityIds, records: toDataRecords(opened, inserted, opened.fields) };
  });

interface RecordUpdate {
  provenance?: Readonly<Record<string, Provenance>>;
  recordId: string;
  values: Readonly<Record<string, JsonValue>>;
}

export interface CanonicalUpdate {
  provenance: ReadonlyMap<string, Provenance>;
  recordId: string;
  writes: ValueWrite[];
}

export const updatedEntries = (updates: readonly CanonicalUpdate[], written: UpdatedRows) => {
  const byRecord = new Map<
    string,
    {
      after: SourceRow | undefined;
      fields: Map<string, { column: string; provenance: Provenance | undefined }>;
    }
  >();

  for (const [index, update] of updates.entries()) {
    const entry = byRecord.get(update.recordId) ?? { after: undefined, fields: new Map() };
    entry.after = written.rows[index] ?? entry.after;

    for (const { target } of update.writes) {
      entry.fields.set(target.id, {
        column: target.sourceColumn,
        provenance: update.provenance.get(target.id),
      });
    }

    byRecord.set(update.recordId, entry);
  }

  return [...byRecord].flatMap(([recordId, { after, fields }]) => {
    const changes = [...fields].flatMap(([fieldId, { column, provenance }]) => {
      const change = {
        after: toStorableJson(after?.values[column] ?? null),
        fieldId,
        before: toStorableJson(written.before.get(recordId)?.values[column] ?? null),
      };

      if (provenance) {
        return [{ ...change, provenance }];
      }

      return sameJson(change.before, change.after) ? [] : [change];
    });

    return (
      changes.length > 0 ? [{ body: { changes, kind: "record_updated" }, recordId }] : []
    ) satisfies NewRecordActivity[];
  });
};

const lastRowsOf = (
  opened: OpenedObject,
  updates: readonly Pick<CanonicalUpdate, "recordId">[],
  written: UpdatedRows,
) => {
  const last = new Map<string, SourceRow>();

  for (const [index, update] of updates.entries()) {
    const row = written.rows[index];

    if (row) {
      last.set(update.recordId, row);
    }
  }

  return toDataRecords(
    opened,
    updates.flatMap((update) => {
      const row = last.get(update.recordId);

      return row ? [row] : [];
    }),
    opened.fields,
  );
};

export const updateRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; records: readonly RecordUpdate[] },
) =>
  await loggedWrite("update", workspace, input.object, async (opened) => {
    const planned = input.records.map((update) => {
      checkRecordId(opened, update.recordId);
      const writes = parseValues(opened, update.values, "update");

      return {
        provenance: provenanceOf(opened, writes, update.provenance),
        recordId: update.recordId,
        writes,
      };
    });

    if (planned.every((update) => update.writes.length === 0)) {
      const rowOf = await requireRows(
        opened,
        planned.map((update) => update.recordId),
        selectColumns(opened, opened.fields),
      );

      return {
        activityIds: [],
        records: toDataRecords(
          opened,
          planned.map((update) => rowOf(update.recordId)),
          opened.fields,
        ),
      };
    }

    assertCan(opened.dto, "update");

    const written = await opened.handle.writer.update(
      opened.binding,
      planned.map((update) => ({
        recordId: update.recordId,
        values: columnValues(update.writes),
      })),
    );

    const canonical = planned.map(
      (update, index) =>
        ({
          ...update,
          recordId: written.recordIds[index] ?? update.recordId,
        }) satisfies CanonicalUpdate,
    );

    const activityIds = await logActivity(
      opened.workspace,
      opened.object,
      updatedEntries(canonical, written),
    );

    return { activityIds, records: lastRowsOf(opened, canonical, written) };
  });

export interface RecordRevert {
  changes: readonly RecordChange[];
  entryId: string;
  recordId: string;
}

const revertedFields = (opened: OpenedObject, changes: readonly RecordChange[]) =>
  changes.map((change) => {
    const target = opened.byId.get(change.fieldId);

    if (!target || !hasLiveColumn(target)) {
      throw badRequest(
        `A field this change wrote is gone from ${opened.object.labelPlural}, so it can't be undone.`,
      );
    }

    const refusal = valueWriteRefusal(target, opened.object, "update");

    if (refusal !== null) {
      throw badValue(target, refusal);
    }

    return { change, target };
  });

export const revertRecordUpdates = async (
  workspace: WorkspaceContext,
  objectId: string,
  reverts: readonly RecordRevert[],
) =>
  await loggedWrite("update", workspace, objectId, async (opened) => {
    assertCan(opened.dto, "update");

    const planned = reverts.map((revert) => ({
      fields: revertedFields(opened, revert.changes),
      revert,
    }));

    const written = await opened.handle.writer.update(
      opened.binding,
      planned.map(({ fields, revert }) => ({
        expect: Object.fromEntries(
          fields.map(({ change, target }) => [target.sourceColumn, change.after]),
        ),
        recordId: revert.recordId,
        values: Object.fromEntries(
          fields.map(({ change, target }) => [target.sourceColumn, change.before]),
        ),
      })),
    );

    const updates = planned.map(({ fields, revert }) => ({
      provenance: new Map<string, Provenance>(),
      recordId: revert.recordId,
      writes: fields.map(({ change, target }) => ({ target, value: change.before })),
    }));

    const reverted = new Map(reverts.map((revert) => [revert.recordId, revert.entryId]));

    const activityIds = await logActivity(
      opened.workspace,
      opened.object,
      updatedEntries(updates, written).map((entry) => {
        const revertsActivityId = reverted.get(entry.recordId);

        return revertsActivityId === undefined ? entry : { ...entry, revertsActivityId };
      }),
    );

    return { activityIds, records: lastRowsOf(opened, updates, written) };
  });

export const deleteRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordIds: readonly string[] },
) =>
  await loggedWrite("delete", workspace, input.object, async (opened) => {
    assertCan(opened.dto, "delete");
    requireKey(opened.object);

    for (const recordId of input.recordIds) {
      checkRecordId(opened, recordId);
    }

    const removed = await opened.handle.writer.delete(opened.binding, [
      ...new Set(input.recordIds),
    ]);

    const activityIds = await logActivity(
      opened.workspace,
      opened.object,
      removed.recordIds.map((recordId) => ({ body: { kind: "record_deleted" }, recordId })),
    );

    return { activityIds, deleted: removed.count };
  });

/** Unlike a write's activity, the note is the write: when it can't be saved, it fails. */
export const addRecordNote = async (
  workspace: WorkspaceContext,
  input: { message: string; object: string; recordId: string },
) =>
  await loggedWrite("note", workspace, input.object, async (opened) => {
    checkRecordId(opened, input.recordId);
    const rowOf = await requireRows(opened, [input.recordId], []);

    return {
      objectLabel: opened.object.labelSingular,
      row: await insertActivityRow(db, workspace, {
        body: { kind: "note_added", message: input.message },
        objectId: opened.object.id,
        recordId: rowOf(input.recordId).id,
      }),
    };
  });
