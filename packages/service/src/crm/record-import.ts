// A batch is written all or none in one source transaction. Each record it changed is logged as an
// edit undo puts back, so an import overwrites nothing for good; its inserts are final, as a
// create's are.
import { ORPCError } from "@orpc/server";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { attributeErrorData } from "@repo/contract/error-data";
import { canonicalJson } from "@repo/contract/layer/layers";
import type {
  ImportFailure,
  ImportRecordsInput,
  ImportRefusedData,
  ImportResult,
} from "@repo/contract/record/import-schema";
import { MAX_IMPORT_FAILURES } from "@repo/contract/record/import-schema";

import { explicitIdOf } from "../datasource/compile";
import type { SourceRow } from "../datasource/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { NewObjectActivity, NewRecordActivity } from "./activity-log";
import { recordActivity } from "./activity-log";
import type { AttributeRow } from "./dto";
import { badRequest, badValue, toClientError } from "./errors";
import type { LoadObjectRows } from "./metadata";
import { resolveAttributes } from "./metadata";
import type { CanonicalUpdate, RecordScope, ValueWrite } from "./records";
import {
  announceWrites,
  assertCan,
  columnValues,
  createConflictOf,
  keyOf,
  loggedWrite,
  lookUpRows,
  openWrite,
  parseValues,
  run,
  updatedEntries,
} from "./records";

type Match =
  | { attributes: AttributeRow[]; kind: "key" }
  | { attribute: AttributeRow; kind: "value" };

interface ParsedRow {
  index: number;
  writes: ValueWrite[];
}

interface Plan {
  failures: ImportFailure[];
  inserts: ParsedRow[];
  skipped: number;
  updates: (ParsedRow & { recordId: string })[];
}

const keyAttributesOf = (scope: RecordScope) =>
  keyOf(scope).map(
    (column) =>
      scope.attributes.find((row) => row.columnName === column && hasLiveColumn(row)) ?? null,
  );

const matchOf = (scope: RecordScope, refs: readonly string[] | undefined): Match => {
  const key = keyAttributesOf(scope);
  const named = refs ? resolveAttributes(scope.object.labelPlural, scope.attributes, refs) : null;
  const byKey =
    named === null || (named.length === key.length && named.every((row) => key.includes(row)));
  if (byKey) {
    const attributes = key.filter((row) => row !== null);
    if (attributes.length !== key.length) {
      throw badRequest(
        `A column of ${scope.object.labelPlural}' key has no field, so rows can't be matched by the key: match by another attribute.`,
      );
    }
    return { attributes, kind: "key" };
  }
  const [only] = named;
  if (!only || named.length > 1) {
    throw badRequest(
      `Match ${scope.object.labelPlural.toLowerCase()} by their key, or by one other attribute.`,
    );
  }
  if (!hasLiveColumn(only)) {
    throw badValue(only, `${only.label} no longer exists in the source table.`);
  }
  if (only.isArray) {
    throw badValue(only, `${only.label} holds a list, so rows can't be matched by it.`);
  }
  return { attribute: only, kind: "value" };
};

const failureOf = (scope: RecordScope, index: number, cause: unknown): ImportFailure => {
  const refusal = toClientError(cause, scope.attributeOf);
  if (!(refusal instanceof ORPCError) || refusal.code !== "BAD_REQUEST") {
    throw refusal;
  }
  const data = attributeErrorData.safeParse(refusal.data);
  return {
    attributeId: data.success ? data.data.attributeId : null,
    index,
    message: refusal.message,
  };
};

const valueOf = (writes: readonly ValueWrite[], target: AttributeRow): JsonValue =>
  writes.find((write) => write.target.id === target.id)?.value ?? null;

const requiredOf = (scope: RecordScope) =>
  scope.attributes.filter(
    (row) => hasLiveColumn(row) && !row.isNullable && !row.hasDefault && !row.isReadOnly,
  );

const lookUp = async (
  scope: RecordScope,
  match: Match,
  rows: readonly ParsedRow[],
): Promise<Map<number, { found: readonly SourceRow[]; text: string }>> => {
  const matched = new Map<number, { found: readonly SourceRow[]; text: string }>();
  if (match.kind === "key") {
    const ids = new Map<number, string>();
    for (const row of rows) {
      const id = explicitIdOf(scope.binding, columnValues(row.writes));
      if (id !== null) {
        ids.set(row.index, id);
      }
    }
    const stored = await lookUpRows(scope, [...ids.values()], []);
    for (const [index, id] of ids) {
      const found = stored.get(id);
      // Matched by the stored id, so "01" and "1" are one record.
      matched.set(index, { found: found ? [found] : [], text: found?.id ?? id });
    }
    return matched;
  }
  const texts = new Map<string, JsonValue>();
  for (const row of rows) {
    const value = valueOf(row.writes, match.attribute);
    if (value !== null) {
      texts.set(canonicalJson(value), value);
    }
  }
  const values = [...texts.values()];
  const found = await run(scope, () =>
    scope.handle.reader.matchValues(scope.binding, match.attribute.columnName, values, []),
  );
  const byText = new Map<string, SourceRow[]>();
  for (const { at, row } of found) {
    const text = canonicalJson(values[at] ?? null);
    byText.set(text, [...(byText.get(text) ?? []), row]);
  }
  for (const row of rows) {
    const value = valueOf(row.writes, match.attribute);
    if (value !== null) {
      const text = canonicalJson(value);
      matched.set(row.index, { found: byText.get(text) ?? [], text });
    }
  }
  return matched;
};

const matchName = (match: Match) => (match.kind === "value" ? match.attribute.label : "the key");

/** An update drops the key, which the match found the record by. */
const settleMatch = (
  plan: Plan,
  onConflict: ImportRecordsInput["onConflict"],
  row: ParsedRow,
  recordId: string,
  keyIds: ReadonlySet<string>,
): "conflict" | null => {
  switch (onConflict) {
    case "skip": {
      plan.skipped += 1;
      return null;
    }
    case "error": {
      return "conflict";
    }
    case "update": {
      const writes = row.writes.filter(
        (write) => !keyIds.has(write.target.id) && !write.target.isPrimaryKey,
      );
      if (writes.length === 0) {
        plan.skipped += 1;
      } else {
        plan.updates.push({ index: row.index, recordId, writes });
      }
      return null;
    }
    default: {
      return onConflict satisfies never;
    }
  }
};

const planOf = async (
  scope: RecordScope,
  input: ImportRecordsInput,
  match: Match,
): Promise<Plan> => {
  const plan: Plan = { failures: [], inserts: [], skipped: 0, updates: [] };
  const fail = (index: number, message: string, attribute: AttributeRow | null = null) => {
    plan.failures.push({ attributeId: attribute?.id ?? null, index, message });
  };
  const parsed: ParsedRow[] = [];
  for (const [index, values] of input.rows.entries()) {
    try {
      const writes = parseValues(scope, values, "create");
      if (writes.every((write) => write.value === null)) {
        fail(index, "It has no values.");
      } else {
        parsed.push({ index, writes });
      }
    } catch (error) {
      plan.failures.push(failureOf(scope, index, error));
    }
  }
  const matched = await lookUp(scope, match, parsed);
  const required = requiredOf(scope);
  const firstAt = new Map<string, number>();
  const keyIds = new Set(match.kind === "key" ? match.attributes.map((row) => row.id) : []);
  const matchAttribute = match.kind === "value" ? match.attribute : (match.attributes[0] ?? null);
  for (const row of parsed) {
    const found = matched.get(row.index);
    const earlier = found ? firstAt.get(found.text) : undefined;
    if (found && earlier !== undefined) {
      fail(row.index, "It matches the same record as an earlier row.", matchAttribute);
      continue;
    }
    if (found) {
      firstAt.set(found.text, row.index);
    }
    const [record, ...others] = found?.found ?? [];
    if (!record) {
      const missing = required.find((target) => valueOf(row.writes, target) === null);
      if (missing) {
        fail(row.index, `${missing.label} is required.`, missing);
      } else {
        plan.inserts.push(row);
      }
      continue;
    }
    if (others.length > 0 || record.id === null) {
      fail(
        row.index,
        `It matches several ${scope.object.labelPlural.toLowerCase()} by ${matchName(match)}: match by an attribute whose values are unique.`,
        matchAttribute,
      );
      continue;
    }
    if (settleMatch(plan, input.onConflict, row, record.id, keyIds) === "conflict") {
      fail(
        row.index,
        `A ${scope.object.labelSingular.toLowerCase()} with this ${matchName(match).toLowerCase()} exists already (${record.id}).`,
        matchAttribute,
      );
    }
  }
  plan.failures.sort((a, b) => a.index - b.index);
  return plan;
};

const refusedBatch = (failures: readonly [ImportFailure, ...ImportFailure[]]) => {
  const [first] = failures;
  const more = failures.length - 1;
  const data: ImportRefusedData = { index: first.index };
  if (first.attributeId !== null) {
    data.attributeId = first.attributeId;
  }
  return new ORPCError("BAD_REQUEST", {
    data,
    message: `${first.message}${more > 0 ? ` ${more} more rows fail too.` : ""} The batch wrote nothing: a dry run lists every row that fails.`,
  });
};

export const importRecords = (
  workspace: WorkspaceContext,
  input: ImportRecordsInput,
  load?: LoadObjectRows,
): Promise<ImportResult> =>
  loggedWrite("import", input.object, async (write) => {
    const scope = await openWrite(workspace, write, load);
    const match = matchOf(scope, input.match);
    const plan = await planOf(scope, input, match);
    if (plan.inserts.length > 0) {
      assertCan(scope, scope.dto.canInsert, "created");
    }
    if (plan.updates.length > 0) {
      assertCan(scope, scope.dto.canUpdate, "edited");
    }
    const counts = {
      inserted: plan.inserts.length,
      skipped: plan.skipped,
      updated: plan.updates.length,
    };
    if (input.dryRun) {
      return {
        ...counts,
        activityIds: [],
        dryRun: true,
        failed: plan.failures.length,
        failures: plan.failures.slice(0, MAX_IMPORT_FAILURES),
      };
    }
    const [failure, ...more] = plan.failures;
    if (failure) {
      throw refusedBatch([failure, ...more]);
    }
    const written = await run(scope, async () => {
      try {
        return await scope.handle.writer.importRows(scope.binding, {
          inserts: plan.inserts.map((row) => columnValues(row.writes)),
          updates: plan.updates.map((row) => ({
            recordId: row.recordId,
            values: columnValues(row.writes),
          })),
        });
      } catch (error) {
        throw createConflictOf(scope, error);
      }
    });
    const updates: CanonicalUpdate[] = plan.updates.map((row) => ({
      provenance: new Map(),
      recordId: row.recordId,
      writes: row.writes,
    }));
    const edits = updatedEntries(updates, written.updated);
    const batch: NewObjectActivity[] =
      counts.inserted + counts.updated > 0
        ? [{ body: { kind: "records_imported", ...counts }, recordId: null }]
        : [];
    const logged = await recordActivity(workspace, scope.object, [...edits, ...batch]);
    // Only the edits: activity.undo refuses the batch's entry, and these ids are what it takes.
    const activityIds = logged.slice(0, edits.length);
    const created: NewRecordActivity[] = written.inserted.flatMap((row) =>
      row.id === null ? [] : [{ body: { changes: [], kind: "record_created" }, recordId: row.id }],
    );
    announceWrites(scope, [...edits, ...created], activityIds);
    return { ...counts, activityIds, dryRun: false, failed: 0, failures: [] };
  });
