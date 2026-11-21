import { ORPCError } from "@orpc/server";
import { hasLiveColumn, isRequiredOnCreate } from "@repo/contract/crm/attribute-schema";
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

import { explicitIdOf } from "../postgres/compile";
import type { SourceRow } from "../postgres/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { NewObjectActivity } from "../activity/activity-log";
import { recordActivity } from "../activity/activity-log";
import { automateAfterWrite } from "../automation/automation-runs";
import { assertCan, capabilitiesOf } from "../crm/capabilities";
import { liveColumnOf } from "../data-source/drift";
import type { AttributeRow, ObjectRow } from "../crm/dto";
import { badRequest, badValue, toClientError } from "../crm/errors";
import { resolveAttributes } from "../crm/metadata";
import { requireKey } from "../object/object-key";
import type { CanonicalUpdate, RecordScope, ValueWrite } from "./records";
import { columnValues, loggedWrite, lookUpRows, parseValues, run, updatedEntries } from "./records";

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

const matchOf = (scope: RecordScope, refs: readonly string[] | undefined) => {
  const key = keyAttributesOf(scope);
  const named = refs ? resolveAttributes(scope.object.labelPlural, scope.attributes, refs) : null;

  const byKey =
    named === null || (named.length === key.length && named.every((row) => key.includes(row)));

  if (byKey) {
    const attributes = key.filter((row) => row !== null);

    if (attributes.length !== key.length) {
      throw badRequest(
        `A column of ${scope.object.labelPlural}' key has no field, so rows can't be matched by the key: match by another field.`,
      );
    }

    return { attributes, kind: "key" } satisfies Match;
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

  return { attribute: only, kind: "value" } satisfies Match;
};

const failureOf = (scope: RecordScope, index: number, cause: unknown) => {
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

const valueOf = (writes: readonly ValueWrite[], target: AttributeRow) =>
  writes.find((write) => write.target.id === target.id)?.value ?? null;

const requiredOf = (scope: RecordScope) =>
  scope.attributes.filter((row) =>
    isRequiredOnCreate(row, capabilitiesOf(row, scope.dto).writable),
  );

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

const matchNoun = (match: Match) =>
  match.kind === "value" ? match.attribute.label.toLowerCase() : "key";

const failed = (message: string, attribute: AttributeRow | null) =>
  ({
    attributeId: attribute?.id ?? null,
    kind: "fail",
    message,
  }) satisfies RowOutcome;

const matchedOutcome = (
  row: ParsedRow,
  recordId: string,
  { match, object, onConflict }: OutcomeRules,
  matchAttribute: AttributeRow | null,
) => {
  switch (onConflict) {
    case "skip": {
      return { kind: "skip" } satisfies RowOutcome;
    }

    case "error": {
      return failed(
        `A ${object.labelSingular.toLowerCase()} with this ${matchName(match).toLowerCase()} exists already (${recordId}).`,
        matchAttribute,
      );
    }

    case "update": {
      const writes = row.writes.filter((write) => !isKeyColumn(object, write.target.columnName));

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
  const matchAttribute = match.kind === "value" ? match.attribute : (match.attributes[0] ?? null);

  if (repeated) {
    return failed(
      found.length === 0
        ? `An earlier row has the same ${matchNoun(match)}, and one import can't create two ${rules.object.labelPlural.toLowerCase()} with it.`
        : "It matches the same record as an earlier row.",
      matchAttribute,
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
      matchAttribute,
    );
  }

  return matchedOutcome(row, record.id, rules, matchAttribute);
};

const planOf = async (scope: RecordScope, input: ImportRecordsInput, match: Match) => {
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

export const importRecords = (workspace: WorkspaceContext, input: ImportRecordsInput) =>
  loggedWrite("import", workspace, input.object, async (scope) => {
    const { insert, update } = scope.dto.writeAccess;

    if (!insert.allowed && !update.allowed) {
      assertCan(scope.dto, "insert");
    }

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

    automateAfterWrite(
      workspace,
      scope.object.id,
      written.inserted.flatMap((row) =>
        row.id === null
          ? []
          : [{ body: { changes: [], kind: "record_created" as const }, recordId: row.id }],
      ),
    );

    return { ...counts, activityIds, dryRun: false } satisfies ImportResult;
  });
