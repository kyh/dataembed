import { ORPCError } from "@orpc/server";
import { hasLiveColumn, isRequiredOnCreate } from "@repo/contract/field/field-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { fieldErrorData } from "@repo/contract/error-data";
import { canonicalJson } from "@repo/contract/value/value-text";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import type {
  ImportConflictPolicy,
  ImportFailure,
  ImportRecordsInput,
  ImportRefusedData,
  ImportResult,
} from "@repo/contract/record/import-schema";
import { MAX_IMPORT_FAILURES } from "@repo/contract/record/import-schema";

import { explicitIdOf } from "../postgres/compile";
import type { SourceRow } from "../postgres/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { NewObjectActivity } from "../activity/activity-log";
import { recordActivity } from "../activity/activity-log";
import { assertCan, capabilitiesOf } from "../object/capabilities";
import { liveColumnOf } from "../data-source/drift";
import type { FieldRow } from "../field/field-dto";
import type { ObjectRow } from "../object/object-dto";
import { badRequest, badValue, toClientError } from "../errors";
import { resolveFields } from "../object/metadata";
import { requireKey } from "../object/object-key";
import type { CanonicalUpdate, RecordScope, ValueWrite } from "./records";
import { columnValues, loggedWrite, lookUpRows, parseValues, run, updatedEntries } from "./records";

type Match = { fields: FieldRow[]; kind: "key" } | { field: FieldRow; kind: "value" };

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

type RowOutcome =
  | (Omit<ImportFailure, "index"> & { kind: "fail" })
  | { kind: "insert" }
  | { kind: "skip" }
  | { kind: "update"; recordId: string; writes: ValueWrite[] };

interface OutcomeRules {
  match: Match;
  object: Pick<ObjectRow, "labelPlural" | "labelSingular" | "keyColumns">;
  onConflict: ImportConflictPolicy;
  required: readonly FieldRow[];
}

const keyFieldsOf = (scope: RecordScope) =>
  requireKey(scope.object).map(
    (column) =>
      scope.fields.find((row) => row.sourceColumn === column && hasLiveColumn(row)) ?? null,
  );

const matchOf = (scope: RecordScope, refs: readonly string[] | undefined) => {
  const key = keyFieldsOf(scope);
  const named = refs ? resolveFields(scope.object.labelPlural, scope.fields, refs) : null;

  const byKey =
    named === null || (named.length === key.length && named.every((row) => key.includes(row)));

  if (byKey) {
    const fields = key.filter((row) => row !== null);

    if (fields.length !== key.length) {
      throw badRequest(
        `A column of ${scope.object.labelPlural}' key has no field, so rows can't be matched by the key: match by another field.`,
      );
    }

    return { fields, kind: "key" } satisfies Match;
  }

  const [only] = named;

  if (!only || named.length > 1) {
    throw badRequest(
      `Match ${scope.object.labelPlural.toLowerCase()} by their key, or by one other field.`,
    );
  }

  liveColumnOf(scope, only);

  if (only.isArray) {
    throw badValue(only, `${only.label} holds a list, so rows can't be matched by it.`);
  }

  return { field: only, kind: "value" } satisfies Match;
};

const failureOf = (scope: RecordScope, index: number, cause: unknown) => {
  const refusal = toClientError(cause, scope.fieldOf);

  if (!(refusal instanceof ORPCError) || refusal.code !== "BAD_REQUEST") {
    throw refusal;
  }

  const data = fieldErrorData.safeParse(refusal.data);

  return {
    fieldId: data.success ? data.data.fieldId : null,
    index,
    message: refusal.message,
  };
};

const valueOf = (writes: readonly ValueWrite[], target: FieldRow) =>
  writes.find((write) => write.target.id === target.id)?.value ?? null;

const requiredOf = (scope: RecordScope) =>
  scope.fields.filter((row) => isRequiredOnCreate(row, capabilitiesOf(row, scope.dto).writable));

const lookUp = async (scope: RecordScope, match: Match, rows: readonly ParsedRow[]) => {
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
      matched.set(index, { found: found ? [found] : [], text: found?.id ?? id });
    }

    return matched;
  }

  const texts = new Map<string, JsonValue>();

  for (const row of rows) {
    const value = valueOf(row.writes, match.field);

    if (value !== null) {
      texts.set(canonicalJson(value), value);
    }
  }

  const values = [...texts.values()];

  const found = await run(scope, () =>
    scope.handle.reader.matchValues(scope.binding, match.field.sourceColumn, values, []),
  );

  const byText = new Map<string, SourceRow[]>();

  for (const { at, row } of found) {
    const text = canonicalJson(values[at] ?? null);
    byText.set(text, [...(byText.get(text) ?? []), row]);
  }

  for (const row of rows) {
    const value = valueOf(row.writes, match.field);

    if (value !== null) {
      const text = canonicalJson(value);
      matched.set(row.index, { found: byText.get(text) ?? [], text });
    }
  }

  return matched;
};

const matchName = (match: Match) => (match.kind === "value" ? match.field.label : "the key");

const matchNoun = (match: Match) =>
  match.kind === "value" ? match.field.label.toLowerCase() : "key";

const failed = (message: string, field: FieldRow | null) =>
  ({
    fieldId: field?.id ?? null,
    kind: "fail",
    message,
  }) satisfies RowOutcome;

const matchedOutcome = (
  row: ParsedRow,
  recordId: string,
  { match, object, onConflict }: OutcomeRules,
  matchField: FieldRow | null,
) => {
  switch (onConflict) {
    case "skip": {
      return { kind: "skip" } satisfies RowOutcome;
    }

    case "error": {
      return failed(
        `A ${object.labelSingular.toLowerCase()} with this ${matchName(match).toLowerCase()} exists already (${recordId}).`,
        matchField,
      );
    }

    case "update": {
      const writes = row.writes.filter((write) => !isKeyColumn(object, write.target.sourceColumn));

      return (
        writes.length === 0 ? { kind: "skip" } : { kind: "update", recordId, writes }
      ) satisfies RowOutcome;
    }

    default: {
      return onConflict satisfies never;
    }
  }
};

const rowOutcome = (
  row: ParsedRow,
  found: readonly SourceRow[],
  repeated: boolean,
  rules: OutcomeRules,
) => {
  const { match } = rules;
  const matchField = match.kind === "value" ? match.field : (match.fields[0] ?? null);

  if (repeated) {
    return failed(
      found.length === 0
        ? `An earlier row has the same ${matchNoun(match)}, and one import can't create two ${rules.object.labelPlural.toLowerCase()} with it.`
        : "It matches the same record as an earlier row.",
      matchField,
    );
  }

  const [record, ...others] = found;

  if (!record) {
    const missing = rules.required.find((target) => valueOf(row.writes, target) === null);

    return (
      missing ? failed(`${missing.label} is required.`, missing) : { kind: "insert" }
    ) satisfies RowOutcome;
  }

  if (others.length > 0 || record.id === null) {
    return failed(
      `It matches several ${rules.object.labelPlural.toLowerCase()} by ${matchName(match)}: match by a field whose values are unique.`,
      matchField,
    );
  }

  return matchedOutcome(row, record.id, rules, matchField);
};

const planOf = async (scope: RecordScope, input: ImportRecordsInput, match: Match) => {
  const plan: Plan = { failures: [], inserts: [], skipped: 0, updates: [] };
  const parsed: ParsedRow[] = [];

  for (const [index, values] of input.rows.entries()) {
    try {
      const writes = parseValues(scope, values, "create");

      if (writes.every((write) => write.value === null)) {
        plan.failures.push({ fieldId: null, index, message: "It has no values." });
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
        const { fieldId, message } = outcome;
        plan.failures.push({ fieldId, index: row.index, message });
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

  if (first.fieldId !== null) {
    data.fieldId = first.fieldId;
  }

  return new ORPCError("BAD_REQUEST", {
    data,
    message: `${first.message}${more > 0 ? ` ${more} more rows fail too.` : ""} The batch wrote nothing: a dry run lists every row that fails.`,
  });
};

export const importRecords = (workspace: WorkspaceContext, input: ImportRecordsInput) =>
  loggedWrite("import", workspace, input.object, async (scope) => {
    const { create, update } = scope.dto.writeAccess;

    if (!create.allowed && !update.allowed) {
      assertCan(scope.dto, "create");
    }

    const match = matchOf(scope, input.match);
    const plan = await planOf(scope, input, match);

    if (plan.inserts.length > 0) {
      assertCan(scope.dto, "create");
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
      } satisfies ImportResult;
    }

    const [failure, ...more] = plan.failures;

    if (failure) {
      throw refusedBatch([failure, ...more]);
    }

    const written = await run(scope, () =>
      scope.handle.writer.importRows(scope.binding, {
        inserts: plan.inserts.map((row) => columnValues(row.writes)),
        updates: plan.updates.map((row) => ({
          recordId: row.recordId,
          values: columnValues(row.writes),
        })),
      }),
    );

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
    const activityIds = logged.slice(0, edits.length);

    return { ...counts, activityIds, dryRun: false } satisfies ImportResult;
  });
