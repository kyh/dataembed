import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { DataRecord, ReferenceLabels } from "@repo/contract/record/record-schema";
import { referenceIdOf } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { valueText } from "@repo/contract/value/value-text";

import type { FieldRow } from "../field/field-dto.ts";
import { sameColumns } from "../object/metadata.ts";
import type { OpenedObject, OpenReached } from "./open-object.ts";
import { reachedObjects, withRecordErrors } from "./open-object.ts";

export const labelColumnOf = ({ label }: Pick<OpenedObject, "label">) =>
  label && hasLiveColumn(label) ? label.sourceColumn : null;

export const labelText = (value: JsonValue | undefined) => valueText(value) || null;

export const isKeyOf = (opened: OpenedObject, columns: readonly string[] | undefined) =>
  columns !== undefined && sameColumns(opened.binding.keyColumns, columns);

type Labels = ReferenceLabels[string];

const labelsOf = async (target: OpenedObject, recordIds: readonly string[]) => {
  const labels: Labels = {};
  const labelColumn = labelColumnOf(target);

  if (labelColumn === null || target.binding.keyColumns === null) {
    return labels;
  }

  const rows = await withRecordErrors(
    target,
    async () => await target.handle.reader.getMany(target.binding, [...recordIds], [labelColumn]),
  );

  for (const row of rows) {
    const text = labelText(row.values[labelColumn]);

    if (row.id !== null && text !== null) {
      labels[row.id] = text;
    }
  }

  return labels;
};

const referencesByTarget = (requested: readonly FieldRow[]) => {
  const byTarget = new Map<string, FieldRow[]>();

  for (const target of requested) {
    const reference = target.type === "record_reference" ? target.config.reference : undefined;

    if (reference) {
      byTarget.set(reference.targetObjectId, [
        ...(byTarget.get(reference.targetObjectId) ?? []),
        target,
      ]);
    }
  }

  return byTarget;
};

export const openReferenceTargets = (opened: OpenedObject, requested: readonly FieldRow[]) => {
  const open = reachedObjects(opened);
  void Promise.allSettled(
    [...referencesByTarget(requested).keys()].map(async (id) => await open(id)),
  );

  return open;
};

/** One batched lookup per target object; references not to its key are skipped. */
export const referenceLabelsOf = async (
  opened: OpenedObject,
  records: readonly DataRecord[],
  requested: readonly FieldRow[],
  open: OpenReached = reachedObjects(opened),
) => {
  const valuesOf = (references: readonly FieldRow[]) =>
    new Set(
      records.flatMap((record) =>
        references.flatMap((reference) => referenceIdOf(record.values[reference.id]) ?? []),
      ),
    );

  const byTarget = referencesByTarget(requested);

  const labels = await Promise.all(
    [...byTarget].map<Promise<[string, Awaited<ReturnType<typeof labelsOf>>][]>>(
      async ([targetObjectId, references]) => {
        if (valuesOf(references).size === 0) {
          return [];
        }

        const target = await open(targetObjectId);

        const ids = valuesOf(
          references.filter((reference) =>
            isKeyOf(target, reference.config.reference?.targetColumns),
          ),
        );

        return ids.size > 0 ? [[targetObjectId, await labelsOf(target, [...ids])]] : [];
      },
    ),
  );

  return Object.fromEntries(labels.flat());
};
