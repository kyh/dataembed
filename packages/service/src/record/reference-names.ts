import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isText } from "@repo/contract/value/value-schema";

import type { FieldRow } from "../field/field-dto.ts";
import { sameColumns } from "../object/metadata.ts";
import { KIND_TEXT } from "../postgres/normalize.ts";
import type { ColumnBinding } from "../postgres/source.ts";
import type { OpenedObject } from "./open-object.ts";
import { reachedObjects, withRecordErrors } from "./open-object.ts";
import type { ValueWrite } from "./record-writes.ts";

interface NamedTarget {
  key: ColumnBinding;
  label: FieldRow;
  reference: FieldRow;
  target: OpenedObject;
}

interface NamedRow {
  index: number;
  writes: ValueWrite[];
}

type NamedOutcome =
  | { failure: { fieldId: string; message: string }; kind: "fail" }
  | { kind: "named"; writes: ValueWrite[] };

const columnOf = (opened: OpenedObject, column: string | undefined) =>
  opened.binding.columns.find((binding) => binding.column === column) ?? null;

const nameIn = (key: ColumnBinding, value: JsonValue) =>
  isText(value) && KIND_TEXT[key.kind].accepts?.(value) !== true ? value : null;

const mayHoldName = (label: ColumnBinding | null, text: string) =>
  label !== null && !label.isArray && KIND_TEXT[label.kind].accepts?.(text) !== false;

const namedTargetOf = async (reference: FieldRow, open: ReturnType<typeof reachedObjects>) => {
  const link = reference.type === "record_reference" ? reference.config.reference : undefined;

  if (!link || link.targetColumns.length !== 1) {
    return null;
  }

  const target = await open(link.targetObjectId);
  const { label } = target;
  const key = columnOf(target, link.targetColumns[0]);

  return label &&
    hasLiveColumn(label) &&
    key &&
    sameColumns(target.binding.keyColumns, link.targetColumns)
    ? ({ key, label, reference, target } satisfies NamedTarget)
    : null;
};

const namesOf = (named: NamedTarget, rows: readonly NamedRow[]) => {
  const label = columnOf(named.target, named.label.sourceColumn);

  return [
    ...new Set(
      rows.flatMap((row) =>
        row.writes.flatMap(({ target, value }) => {
          const name = target.id === named.reference.id ? nameIn(named.key, value) : null;

          return name !== null && mayHoldName(label, name) ? [name] : [];
        }),
      ),
    ),
  ];
};

const idsByName = async (named: NamedTarget, names: readonly string[]) => {
  const { target } = named;

  const found = await withRecordErrors(
    target,
    async () =>
      await target.handle.reader.matchValues(target.binding, named.label.sourceColumn, names, []),
  );

  const ids = new Map<string, string[]>();

  for (const { at, row } of found) {
    const name = names[at];

    if (name !== undefined && row.id !== null) {
      ids.set(name, [...(ids.get(name) ?? []), row.id]);
    }
  }

  return ids;
};

const nameRefusal = (named: NamedTarget, text: string, ids: readonly string[]) => {
  const { labelPlural, labelSingular } = named.target.object;
  const label = named.label.label.toLowerCase();

  if (ids.length > 1) {
    return `Several ${labelPlural.toLowerCase()} have the ${label} “${text}”: give the one you mean by its id.`;
  }

  return ids.length === 0 && named.key.kind !== "text" && named.key.kind !== "other"
    ? `No ${labelSingular.toLowerCase()} has the ${label} “${text}”.`
    : null;
};

const outcomeOf = (
  row: NamedRow,
  resolved: ReadonlyMap<string, { ids: ReadonlyMap<string, string[]>; named: NamedTarget }>,
) => {
  const writes: ValueWrite[] = [];

  for (const write of row.writes) {
    const found = resolved.get(write.target.id);
    const text = found ? nameIn(found.named.key, write.value) : null;

    if (!found || text === null) {
      writes.push(write);
    } else {
      const ids = found.ids.get(text) ?? [];
      const [only] = ids;
      const refusal = nameRefusal(found.named, text, ids);

      if (refusal !== null) {
        return {
          failure: { fieldId: write.target.id, message: refusal },
          kind: "fail",
        } satisfies NamedOutcome;
      }

      writes.push(only === undefined ? write : { target: write.target, value: only });
    }
  }

  return { kind: "named", writes } satisfies NamedOutcome;
};

/**
 * A reference written as the related record's label (a company's name) becomes its id: one
 * batched lookup per reference. A name no record has, or several do, fails the row.
 */
export const referencesByName = async (opened: OpenedObject, rows: readonly NamedRow[]) => {
  const written = new Map<string, FieldRow>();

  for (const row of rows) {
    for (const { target } of row.writes) {
      if (target.type === "record_reference") {
        written.set(target.id, target);
      }
    }
  }

  const open = reachedObjects(opened);

  const lookups = await Promise.all(
    [...written.values()].map(async (reference) => {
      const named = await namedTargetOf(reference, open);
      const names = named ? namesOf(named, rows) : [];

      return named && names.length > 0 ? [{ ids: await idsByName(named, names), named }] : [];
    }),
  );

  const resolved = new Map(lookups.flat().map((lookup) => [lookup.named.reference.id, lookup]));

  return new Map(rows.map((row) => [row.index, outcomeOf(row, resolved)]));
};
