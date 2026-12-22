import { ORPCError } from "@orpc/server";
import { fieldErrorData } from "@repo/contract/error-data";
import { hasLiveColumn, isRequiredOnCreate } from "@repo/contract/field/field-schema";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import type {
  ImportConflictPolicy,
  ImportFailure,
  ImportRecordsInput,
  ImportRefusedData,
  ImportResult,
} from "@repo/contract/record/import-schema";
import { MAX_IMPORT_FAILURES } from "@repo/contract/record/import-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { canonicalJson } from "@repo/contract/value/value-text";

import type { NewObjectActivity } from "../activity/activity-log.ts";
import { logActivity } from "../activity/activity-log.ts";
import { liveColumnOf } from "../data-source/drift.ts";
import { badRequest, badValue, toClientError } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { assertCan, capabilitiesOf } from "../object/capabilities.ts";
import { resolveFields } from "../object/metadata.ts";
import type { ObjectRow } from "../object/object-dto.ts";
import { requireKey } from "../object/object-key.ts";
import { explicitIdOf } from "../postgres/compile.ts";
import type { SourceRow } from "../postgres/source.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import type { OpenedObject } from "./open-object.ts";
import { withRecordErrors } from "./open-object.ts";
import { lookUpRows } from "./record-reads.ts";
import type { CanonicalUpdate, ValueWrite } from "./record-writes.ts";
import { columnValues, loggedWrite, parseValues, updatedEntries } from "./record-writes.ts";
import { referencesByName } from "./reference-names.ts";

type Match = { fields: FieldRow[]; kind: "key" } | { field: FieldRow; kind: "value" };

interface ParsedRow {
  index: number;
  writes: ValueWrite[];
}

interface LocatedRow extends ParsedRow {
  keyId: string | null;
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

const keyFieldsOf = (opened: OpenedObject) =>
  requireKey(opened.object).map(
    (column) =>
      opened.fields.find((row) => row.sourceColumn === column && hasLiveColumn(row)) ?? null,
  );

const matchOf = (opened: OpenedObject, refs: readonly string[] | undefined) => {
  const key = keyFieldsOf(opened);
  const named = refs ? resolveFields(opened.object.labelPlural, opened.fields, refs) : null;

  const byKey =
    named === null || (named.length === key.length && named.every((row) => key.includes(row)));

  if (byKey) {
    const fields = key.filter((row) => row !== null);

    if (fields.length !== key.length) {
      throw badRequest(
        `A column of ${opened.object.labelPlural}' key has no field, so rows can't be matched by the key: match by another field.`,
      );
    }

    return { fields, kind: "key" } satisfies Match;
  }

  const [only] = named;

  if (!only || named.length > 1) {
    throw badRequest(
      `Match ${opened.object.labelPlural.toLowerCase()} by their key, or by one other field.`,
    );
  }

  liveColumnOf(opened, only);

  if (only.isArray) {
    throw badValue(only, `${only.label} holds a list, so rows can't be matched by it.`);
  }

  return { field: only, kind: "value" } satisfies Match;
};

const failureOf = (opened: OpenedObject, index: number, cause: unknown) => {
  const refusal = toClientError(cause, opened.fieldOf);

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

const requiredOf = (opened: OpenedObject) =>
  opened.fields.filter((row) => isRequiredOnCreate(row, capabilitiesOf(row, opened.dto).writable));

const lookUp = async (opened: OpenedObject, match: Match, rows: readonly LocatedRow[]) => {
  const matched = new Map<number, { found: readonly SourceRow[]; text: string }>();

  if (match.kind === "key") {
    const ids = new Map(
      rows.flatMap<[number, string]>((row) => (row.keyId === null ? [] : [[row.index, row.keyId]])),
    );

    const stored = await lookUpRows(opened, [...ids.values()], []);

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

  const found = await withRecordErrors(
    opened,
    async () =>
      await opened.handle.reader.matchValues(opened.binding, match.field.sourceColumn, values, []),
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

const planOf = async (opened: OpenedObject, input: ImportRecordsInput, match: Match) => {
  const plan: Plan = { failures: [], inserts: [], skipped: 0, updates: [] };
  const valued: ParsedRow[] = [];

  for (const [index, values] of input.rows.entries()) {
    try {
      const writes = parseValues(opened, values, "create");

      if (writes.every((write) => write.value === null)) {
        plan.failures.push({ fieldId: null, index, message: "It has no values." });
      } else {
        valued.push({ index, writes });
      }
    } catch (error) {
      plan.failures.push(failureOf(opened, index, error));
    }
  }

  const named = await referencesByName(opened, valued);

  const parsed = valued.flatMap((row) => {
    const outcome = named.get(row.index);

    if (outcome?.kind === "fail") {
      plan.failures.push({ ...outcome.failure, index: row.index });

      return [];
    }

    const writes = outcome?.writes ?? row.writes;

    try {
      const keyId =
        match.kind === "key" ? explicitIdOf(opened.binding, columnValues(writes)) : null;

      return [{ index: row.index, keyId, writes } satisfies LocatedRow];
    } catch (error) {
      plan.failures.push(failureOf(opened, row.index, error));

      return [];
    }
  });

  const matched = await lookUp(opened, match, parsed);

  const rules: OutcomeRules = {
    match,
    object: opened.object,
    onConflict: input.onConflict,
    required: requiredOf(opened),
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
        const exhaustive: never = outcome;
        throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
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

export const importRecords = async (workspace: WorkspaceContext, input: ImportRecordsInput) =>
  await loggedWrite("import", workspace, input.object, async (opened) => {
    const { create, update } = opened.dto.writeAccess;

    if (!create.allowed && !update.allowed) {
      assertCan(opened.dto, "create");
    }

    const match = matchOf(opened, input.match);
    const plan = await planOf(opened, input, match);

    if (plan.inserts.length > 0) {
      assertCan(opened.dto, "create");
    }

    if (plan.updates.length > 0) {
      assertCan(opened.dto, "update");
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

    const written = await withRecordErrors(
      opened,
      async () =>
        await opened.handle.writer.importRows(opened.binding, {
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

    const inserted = written.inserted.flatMap((row) =>
      row.id === null
        ? []
        : [{ body: { changes: [], kind: "record_created" as const }, recordId: row.id }],
    );

    const logged = await logActivity(workspace, opened.object, [...edits, ...batch], inserted);
    const activityIds = logged.slice(0, edits.length);

    return { ...counts, activityIds, dryRun: false } satisfies ImportResult;
  });
