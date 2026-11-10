// A batch is written all or none in one source transaction. Each record it changed is logged as an
// edit undo puts back, so an import overwrites nothing for good; its inserts are final, as a
// create's are.
import { ORPCError } from "@orpc/server";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { attributeErrorData } from "@repo/contract/error-data";
import { canonicalJson } from "@repo/contract/crm/value-text";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import type {
  ImportConflictPolicy,
  ImportFailure,
  ImportRecordsInput,
  ImportRefusedData,
  ImportResult,
} from "@repo/contract/record/import-schema";
import { MAX_IMPORT_FAILURES } from "@repo/contract/record/import-schema";

import { explicitIdOf } from "../datasource/compile";
import type { SourceRow } from "../datasource/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { NewObjectActivity } from "./activity-log";
import { recordActivity } from "./activity-log";
import { assertCan, capabilitiesOf, isRequiredOnCreate } from "./capabilities";
import { liveColumnOf } from "./drift";
import type { AttributeRow, ObjectRow } from "./dto";
import { badRequest, badValue, toClientError } from "./errors";
import type { LoadObjectRows } from "./metadata";
import { resolveAttributes } from "./metadata";
import { requireKey } from "./object-key";
import type { CanonicalUpdate, RecordScope, ValueWrite } from "./records";
import {
  columnValues,
  createConflictOf,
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

/** What one parsed row does, decided from what its match found. */
type RowOutcome =
  | (Omit<ImportFailure, "index"> & { kind: "fail" })
  | { kind: "insert" }
  | { kind: "skip" }
  | { kind: "update"; recordId: string; writes: ValueWrite[] };

interface OutcomeRules {
  match: Match;
  object: Pick<ObjectRow, "labelPlural" | "labelSingular" | "primaryKey">;
  onConflict: ImportConflictPolicy;
  required: readonly AttributeRow[];
}

const keyAttributesOf = (scope: RecordScope) =>
  requireKey(scope.object).map(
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
  liveColumnOf(scope, only);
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
  scope.attributes.filter((row) =>
    isRequiredOnCreate(row, capabilitiesOf(row, scope.dto).writable),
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

const failed = (message: string, attribute: AttributeRow | null): RowOutcome => ({
  attributeId: attribute?.id ?? null,
  kind: "fail",
  message,
});

/** An update drops the key, which the match found the record by. */
const matchedOutcome = (
  row: ParsedRow,
  recordId: string,
  { match, object, onConflict }: OutcomeRules,
  matchAttribute: AttributeRow | null,
): RowOutcome => {
  switch (onConflict) {
    case "skip": {
      return { kind: "skip" };
    }
    case "error": {
      return failed(
        `A ${object.labelSingular.toLowerCase()} with this ${matchName(match).toLowerCase()} exists already (${recordId}).`,
        matchAttribute,
      );
    }
    case "update": {
      const writes = row.writes.filter((write) => !isKeyColumn(object, write.target.columnName));
      return writes.length === 0 ? { kind: "skip" } : { kind: "update", recordId, writes };
    }
    default: {
      return onConflict satisfies never;
    }
  }
};

/** `repeated`: an earlier row of the batch matched the same record. */
const rowOutcome = (
  row: ParsedRow,
  found: readonly SourceRow[],
  repeated: boolean,
  rules: OutcomeRules,
): RowOutcome => {
  const { match } = rules;
  const matchAttribute = match.kind === "value" ? match.attribute : (match.attributes[0] ?? null);
  if (repeated) {
    return failed("It matches the same record as an earlier row.", matchAttribute);
  }
  const [record, ...others] = found;
  if (!record) {
    const missing = rules.required.find((target) => valueOf(row.writes, target) === null);
    return missing ? failed(`${missing.label} is required.`, missing) : { kind: "insert" };
  }
  if (others.length > 0 || record.id === null) {
    return failed(
      `It matches several ${rules.object.labelPlural.toLowerCase()} by ${matchName(match)}: match by an attribute whose values are unique.`,
      matchAttribute,
    );
  }
  return matchedOutcome(row, record.id, rules, matchAttribute);
};

const planOf = async (
  scope: RecordScope,
  input: ImportRecordsInput,
  match: Match,
): Promise<Plan> => {
  const plan: Plan = { failures: [], inserts: [], skipped: 0, updates: [] };
  const parsed: ParsedRow[] = [];
  for (const [index, values] of input.rows.entries()) {
    try {
      const writes = parseValues(scope, values, "create");
      if (writes.every((write) => write.value === null)) {
        plan.failures.push({ attributeId: null, index, message: "It has no values." });
      } else {
        parsed.push({ index, writes });
      }
    } catch (error) {
      plan.failures.push(failureOf(scope, index, error));
    }
  }
  const matched = await lookUp(scope, match, parsed);
  const rules: OutcomeRules = {
    match,
    object: scope.object,
    onConflict: input.onConflict,
    required: requiredOf(scope),
  };
  const firstAt = new Map<string, number>();
  for (const row of parsed) {
    const found = matched.get(row.index);
    const repeated = found !== undefined && firstAt.has(found.text);
    if (found && !repeated) {
      firstAt.set(found.text, row.index);
    }
    const outcome = rowOutcome(row, found?.found ?? [], repeated, rules);
    switch (outcome.kind) {
      case "fail": {
        const { attributeId, message } = outcome;
        plan.failures.push({ attributeId, index: row.index, message });
        break;
      }
      case "insert": {
        plan.inserts.push(row);
        break;
      }
      case "skip": {
        plan.skipped += 1;
        break;
      }
      case "update": {
        plan.updates.push({ index: row.index, recordId: outcome.recordId, writes: outcome.writes });
        break;
      }
      default: {
        throw outcome satisfies never;
      }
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
  loggedWrite("import", input.object, async (write): Promise<ImportResult> => {
    const scope = await openWrite(workspace, write, load);
    const match = matchOf(scope, input.match);
    const plan = await planOf(scope, input, match);
    if (plan.inserts.length > 0) {
      assertCan(scope.dto, "insert");
    }
    if (plan.updates.length > 0) {
      assertCan(scope.dto, "update");
    }
    const counts = {
      inserted: plan.inserts.length,
      skipped: plan.skipped,
      updated: plan.updates.length,
    };
    if (input.dryRun) {
      return {
        ...counts,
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
    return { ...counts, activityIds, dryRun: false };
  });
