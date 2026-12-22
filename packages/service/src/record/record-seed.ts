import { randomBytes } from "node:crypto";

import { hasLiveColumn } from "@repo/contract/field/field-schema";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import { aggregateRecordsInput } from "@repo/contract/record/aggregate-schema";
import type { SeededRecords } from "@repo/contract/record/record-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { and, eq, gt, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity } from "@repo/db/drizzle-schema";

import { insertActivity, logBestEffort } from "../activity/activity-log.ts";
import type { ActivityRow } from "../activity/activity-log.ts";
import { badRequest, conflict, isUniqueViolation, toClientError } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { assertCan, valueWriteRefusal } from "../object/capabilities.ts";
import { requireKey } from "../object/object-key.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import type { OpenedObject } from "./open-object.ts";
import { openObject, withRecordErrors } from "./open-object.ts";
import { aggregateRecords } from "./record-aggregate.ts";
import { listRecords } from "./record-reads.ts";
import { columnValues, loggedWrite, parseValues } from "./record-writes.ts";
import type { SeedContext, SeedField } from "./seed-values.ts";
import { seedValueFor } from "./seed-values.ts";

const SEED_BATCH = 500;
const REFERENCE_CHOICES = 200;
const DELETE_BATCH = 500;

const seedFieldOf = (opened: OpenedObject, row: FieldRow) =>
  ({ ...row, isKey: isKeyColumn(opened.object, row.sourceColumn) }) satisfies SeedField;

const checkedColumnsOf = async (opened: OpenedObject) => {
  const structure = await withRecordErrors(
    opened,
    async () => await opened.handle.reader.structure(opened.binding.schema, opened.binding.table),
  );

  const checks = (structure?.constraints ?? []).flatMap((constraint) =>
    constraint.type === "check" ? [constraint.expression] : [],
  );

  return new Set(
    opened.fields
      .filter((row) => checks.some((check) => check.includes(row.sourceColumn)))
      .map((row) => row.sourceColumn),
  );
};

const seededFields = (opened: OpenedObject, checked: ReadonlySet<string>) =>
  opened.fields
    .filter(
      (row) =>
        hasLiveColumn(row) &&
        row.isArray === (row.type === "multi_select") &&
        valueWriteRefusal(row, opened.object, "create") === null &&
        !(row.hasDefault && isKeyColumn(opened.object, row.sourceColumn)) &&
        !(row.nullable && checked.has(row.sourceColumn)),
    )
    .map((row) => seedFieldOf(opened, row));

const referenceIdsOf = async (opened: OpenedObject, fields: readonly SeedField[]) => {
  const references = fields.flatMap((field) => {
    const target = field.type === "record_reference" ? field.config.reference : undefined;

    return target ? [{ field, target: target.targetObjectId }] : [];
  });

  const picked = await Promise.all(
    references.map(async ({ field, target }) => {
      const page = await listRecords(opened.workspace, {
        fields: [],
        limit: REFERENCE_CHOICES,
        object: target,
      });

      return [field.id, page.records.flatMap((row) => (row.id === null ? [] : [row.id]))] as const;
    }),
  );

  return new Map(picked);
};

const NUMERIC_KEY = /int|serial|numeric/u;

const nextKeysOf = async (
  workspace: WorkspaceContext,
  opened: OpenedObject,
  fields: readonly SeedField[],
) => {
  const numericKeys = fields.filter((field) => field.isKey && NUMERIC_KEY.test(field.sourceType));

  const next = await Promise.all(
    numericKeys.map(async (field) => {
      const { groups } = await aggregateRecords(
        workspace,
        aggregateRecordsInput.parse({
          measures: [{ field: field.id, fn: "max" }],
          object: opened.object.id,
        }),
      );

      const largest = Number(groups[0]?.values[0] ?? 0);

      return [field.id, Math.floor(Number.isFinite(largest) ? largest : 0) + 1] as const;
    }),
  );

  return new Map(next);
};

const requireFillable = (
  opened: OpenedObject,
  fields: readonly SeedField[],
  context: SeedContext,
) => {
  const filled = new Set(fields.map((field) => field.id));

  for (const row of opened.fields) {
    const required = hasLiveColumn(row) && !row.nullable && !row.hasDefault;

    if (required && !filled.has(row.id)) {
      throw badRequest(`${row.label} is required, and a seed can't write it.`);
    }

    const field = fields.find((candidate) => candidate.id === row.id);

    if (required && field && seedValueFor(field, context, 0) === null) {
      throw badRequest(
        field.type === "record_reference"
          ? `${row.label} is required and points at records there are none of yet: seed those first.`
          : `${row.label} is required, and a seed can't make a value for it (a select needs options).`,
      );
    }
  }
};

const recordValues = (fields: readonly SeedField[], context: SeedContext, index: number) => {
  const values: Record<string, JsonValue> = {};

  for (const field of fields) {
    const value = seedValueFor(field, context, index);

    if (value !== null) {
      values[field.id] = value;
    }
  }

  return values;
};

const insertBatch = async (opened: OpenedObject, rows: readonly Record<string, JsonValue>[]) => {
  const writes = rows.map((values) => parseValues(opened, values, "create"));

  const inserted = await withRecordErrors(
    opened,
    async () => await opened.handle.writer.insert(opened.binding, writes.map(columnValues)),
  );

  return inserted.flatMap((row) => (row.id === null ? [] : [row.id]));
};

/**
 * Writes `count` generated records in batches, each one statement through the writer, and logs one
 * `records_seeded` entry of their ids, which undo deletes. A batch that fails stops the run: the
 * ones before stand, and the entry holds them. It wakes no automation: test data is no event.
 */
export const seedRecords = async (
  workspace: WorkspaceContext,
  input: { count: number; object: string },
) =>
  await loggedWrite("create", workspace, input.object, async (opened) => {
    assertCan(opened.dto, "create");
    requireKey(opened.object);
    const fields = seededFields(opened, await checkedColumnsOf(opened));

    const context: SeedContext = {
      nextKey: await nextKeysOf(workspace, opened, fields),
      nonce: randomBytes(3).toString("hex"),
      referenceIds: await referenceIdsOf(opened, fields),
    };

    requireFillable(opened, fields, context);
    const recordIds: string[] = [];

    const seedFrom: (start: number) => Promise<string | null> = async (start) => {
      if (start >= input.count) {
        return null;
      }

      const size = Math.min(SEED_BATCH, input.count - start);

      const rows = Array.from({ length: size }, (_, at) =>
        recordValues(fields, context, start + at),
      );

      try {
        recordIds.push(...(await insertBatch(opened, rows)));
      } catch (error) {
        if (recordIds.length === 0) {
          throw error;
        }

        return error instanceof Error ? error.message : "The database refused a batch.";
      }

      return await seedFrom(start + SEED_BATCH);
    };

    const stoppedBy = await seedFrom(0);

    const activityIds = await logBestEffort(
      opened.workspace,
      [
        {
          body: { count: recordIds.length, kind: "records_seeded", recordIds },
          objectId: opened.object.id,
          recordId: null,
        },
      ],
      `a seed of ${opened.object.labelPlural}`,
    );

    return { activityIds, created: recordIds.length, stoppedBy } satisfies SeededRecords;
  });

const changedSince = async (entry: ActivityRow, objectId: string, recordIds: readonly string[]) => {
  const [changed] =
    recordIds.length === 0
      ? []
      : await db
          .select({ id: activity.id })
          .from(activity)
          .where(
            and(
              eq(activity.workspaceId, entry.workspaceId),
              eq(activity.objectId, objectId),
              inArray(activity.recordId, [...recordIds]),
              gt(activity.createdAt, entry.createdAt),
            ),
          )
          .limit(1);

  return changed !== undefined;
};

/**
 * Deletes what a seed added, while none of it changed since in dataembed: a record edited after
 * the seed holds someone's work, so the undo refuses whole. Records already gone are skipped.
 */
export const undoSeed = async (
  workspace: WorkspaceContext,
  entry: ActivityRow,
  recordIds: readonly string[],
) => {
  if (entry.objectId === null) {
    throw badRequest("That seed names no object.");
  }

  const opened = await openObject(workspace, entry.objectId);
  assertCan(opened.dto, "delete");

  if (await changedSince(entry, opened.object.id, recordIds)) {
    throw conflict(
      "Some of the seeded records changed since, so the seed isn't undone: delete them instead.",
    );
  }

  const batches = Array.from({ length: Math.ceil(recordIds.length / DELETE_BATCH) }, (_, at) =>
    recordIds.slice(at * DELETE_BATCH, (at + 1) * DELETE_BATCH),
  );

  const removed = await runInOrder(
    batches,
    async (batch) =>
      await withRecordErrors(
        opened,
        async () => await opened.handle.writer.delete(opened.binding, batch),
      ),
  );

  const deleted = removed.reduce((sum, { count }) => sum + count, 0);

  try {
    return await insertActivity(db, workspace, [
      {
        body: { count: deleted, kind: "records_unseeded" },
        objectId: opened.object.id,
        recordId: null,
        revertsActivityId: entry.id,
      },
    ]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict("It was undone already.");
    }

    throw toClientError(error);
  }
};
