import { randomBytes } from "node:crypto";

import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import type { SeededRecords } from "@repo/contract/record/record-schema";
import { aggregateRecordsInput } from "@repo/contract/record/aggregate-schema";
import { and, eq, gt, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity } from "@repo/db/drizzle-schema";

import { insertActivity, logBestEffort } from "../activity/activity-log";
import type { ActivityRow } from "../activity/activity-log";
import { assertCan, valueWriteRefusal } from "../crm/capabilities";
import type { AttributeRow } from "../crm/dto";
import { badRequest, conflict, isUniqueViolation, toClientError } from "../crm/errors";
import { requireKey } from "../object/object-key";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { aggregateRecords } from "./record-aggregate";
import type { RecordScope } from "./records";
import { columnValues, listRecords, loggedWrite, openScope, parseValues, run } from "./records";
import type { SeedContext, SeedField } from "./seed-values";
import { seedValueFor } from "./seed-values";

const SEED_BATCH = 500;
const REFERENCE_CHOICES = 200;
const DELETE_BATCH = 500;

const seedFieldOf = (scope: RecordScope, row: AttributeRow) =>
  ({ ...row, isKey: isKeyColumn(scope.object, row.columnName) }) satisfies SeedField;

const checkedColumnsOf = async (scope: RecordScope) => {
  const structure = await run(scope, () =>
    scope.handle.reader.structure(scope.binding.schema, scope.binding.table),
  );

  const checks = (structure?.constraints ?? []).flatMap((constraint) =>
    constraint.type === "check" ? [constraint.expression] : [],
  );

  return new Set(
    scope.attributes
      .filter((row) => checks.some((check) => check.includes(row.columnName)))
      .map((row) => row.columnName),
  );
};

const seededFields = (scope: RecordScope, checked: ReadonlySet<string>) =>
  scope.attributes
    .filter(
      (row) =>
        hasLiveColumn(row) &&
        row.isArray === (row.type === "multi_select") &&
        valueWriteRefusal(row, scope.object, "create") === null &&
        !(row.hasDefault && isKeyColumn(scope.object, row.columnName)) &&
        !(row.isNullable && checked.has(row.columnName)),
    )
    .map((row) => seedFieldOf(scope, row));

const referenceIdsOf = async (scope: RecordScope, fields: readonly SeedField[]) => {
  const references = fields.flatMap((field) => {
    const target = field.type === "record_reference" ? field.config.reference : undefined;

    return target ? [{ field, target: target.targetObjectId }] : [];
  });

  const picked = await Promise.all(
    references.map(async ({ field, target }) => {
      const page = await listRecords(scope.workspace, {
        attributeIds: [],
        limit: REFERENCE_CHOICES,
        object: target,
      });

      return [field.id, page.rows.flatMap((row) => (row.id === null ? [] : [row.id]))] as const;
    }),
  );

  return new Map(picked);
};

const NUMERIC_KEY = /int|serial|numeric/u;

const nextKeysOf = async (
  workspace: WorkspaceContext,
  scope: RecordScope,
  fields: readonly SeedField[],
) => {
  const numericKeys = fields.filter((field) => field.isKey && NUMERIC_KEY.test(field.sourceType));

  const next = await Promise.all(
    numericKeys.map(async (field) => {
      const { groups } = await aggregateRecords(
        workspace,
        aggregateRecordsInput.parse({
          measures: [{ attributeId: field.id, fn: "max" }],
          object: scope.object.id,
        }),
      );

      const largest = Number(groups[0]?.values[0] ?? 0);

      return [field.id, Math.floor(Number.isFinite(largest) ? largest : 0) + 1] as const;
    }),
  );

  return new Map(next);
};

const requireFillable = (
  scope: RecordScope,
  fields: readonly SeedField[],
  context: SeedContext,
) => {
  const filled = new Set(fields.map((field) => field.id));

  for (const row of scope.attributes) {
    const required = hasLiveColumn(row) && !row.isNullable && !row.hasDefault;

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

const insertBatch = async (scope: RecordScope, rows: readonly Record<string, JsonValue>[]) => {
  const writes = rows.map((values) => parseValues(scope, values, "create"));

  const inserted = await run(scope, () =>
    scope.handle.writer.insert(scope.binding, writes.map(columnValues)),
  );

  return inserted.flatMap((row) => (row.id === null ? [] : [row.id]));
};

/**
 * Writes `count` generated records in batches, each one statement through the writer, and logs one
 * `records_seeded` entry of their ids, which undo deletes. A batch that fails stops the run: the
 * ones before stand, and the entry holds them. It wakes no automation: test data is no event.
 */
export const seedRecords = (
  workspace: WorkspaceContext,
  input: { count: number; object: string },
) =>
  loggedWrite("create", workspace, input.object, async (scope) => {
    assertCan(scope.dto, "insert");
    requireKey(scope.object);
    const fields = seededFields(scope, await checkedColumnsOf(scope));

    const context: SeedContext = {
      nextKey: await nextKeysOf(workspace, scope, fields),
      nonce: randomBytes(3).toString("hex"),
      referenceIds: await referenceIdsOf(scope, fields),
    };

    requireFillable(scope, fields, context);
    const recordIds: string[] = [];
    let stoppedBy: string | null = null;

    for (let start = 0; start < input.count && stoppedBy === null; start += SEED_BATCH) {
      const size = Math.min(SEED_BATCH, input.count - start);

      const rows = Array.from({ length: size }, (_, at) =>
        recordValues(fields, context, start + at),
      );

      try {
        recordIds.push(...(await insertBatch(scope, rows)));
      } catch (error) {
        if (recordIds.length === 0) {
          throw error;
        }

        stoppedBy = error instanceof Error ? error.message : "The database refused a batch.";
      }
    }

    const activityIds = await logBestEffort(
      scope.workspace,
      [
        {
          body: { count: recordIds.length, kind: "records_seeded", recordIds },
          objectId: scope.object.id,
          recordId: null,
        },
      ],
      `a seed of ${scope.object.labelPlural}`,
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
              eq(activity.organizationId, entry.organizationId),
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

  const scope = await openScope(workspace, entry.objectId);
  assertCan(scope.dto, "delete");

  if (await changedSince(entry, scope.object.id, recordIds)) {
    throw conflict(
      "Some of the seeded records changed since, so the seed isn't undone: delete them instead.",
    );
  }

  let deleted = 0;

  for (let start = 0; start < recordIds.length; start += DELETE_BATCH) {
    const batch = recordIds.slice(start, start + DELETE_BATCH);
    const removed = await run(scope, () => scope.handle.writer.delete(scope.binding, batch));
    deleted += removed.count;
  }

  try {
    return await insertActivity(db, workspace, [
      {
        body: { count: deleted, kind: "records_unseeded" },
        objectId: scope.object.id,
        recordId: null,
        revertsId: entry.id,
      },
    ]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict("It was undone already.");
    }

    throw toClientError(error);
  }
};
