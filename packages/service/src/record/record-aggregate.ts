import type {
  AggregateGrouping,
  AggregateMeasure,
  AggregateRecordsInput,
  AggregateResult,
} from "@repo/contract/record/aggregate-schema";
import { isGroupable, isMeasurable } from "@repo/contract/record/aggregate-schema";
import type { DataRecord } from "@repo/contract/record/record-schema";

import { liveColumnOf } from "../data-source/drift.ts";
import { badRequest } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { definitionOf } from "../field/field-types.ts";
import type { ReadingContext } from "../workspace/workspace-context.ts";
import type { OpenedObject } from "./open-object.ts";
import { requireField, withRecordErrors } from "./open-object.ts";
import { selectRecords } from "./record-query.ts";
import { referenceLabelsOf } from "./reference-labels.ts";

const aggregatedOf = (target: FieldRow) => ({
  ...target,
  filterVariant: definitionOf(target).filterVariant,
});

const groupingOf = (opened: OpenedObject, target: FieldRow, { bucket }: AggregateGrouping) => {
  const column = liveColumnOf(opened, target);

  if (!isGroupable(aggregatedOf(target))) {
    throw badRequest(
      `Records can't be grouped by ${target.label}: group by a text, number, date, checkbox, select or reference field.`,
    );
  }

  if (bucket !== undefined && definitionOf(target).filterVariant !== "date") {
    throw badRequest(`${target.label} isn't a date, so it can't be grouped by ${bucket}.`);
  }

  return { bucket: bucket ?? null, column };
};

const measureOf = (opened: OpenedObject, measure: AggregateMeasure) => {
  if (measure.fn === "count") {
    return measure;
  }

  const target = requireField(opened, measure.field);
  const column = liveColumnOf(opened, target);

  if (!isMeasurable(measure.fn, aggregatedOf(target))) {
    const takesDates = isMeasurable(measure.fn, { filterVariant: "date", isArray: false });
    throw badRequest(
      `${measure.fn} takes a number${takesDates ? " or a date" : ""} field; ${target.label} isn't one.`,
    );
  }

  return { column, fn: measure.fn };
};

const groupLabelsOf = async (
  opened: OpenedObject,
  groupings: readonly FieldRow[],
  groups: AggregateResult["groups"],
) =>
  await referenceLabelsOf(
    opened,
    groups.map(
      (group) =>
        ({
          id: "",
          values: Object.fromEntries(
            groupings.map((target, index) => [target.id, group.keys[index] ?? null]),
          ),
        }) satisfies DataRecord,
    ),
    groupings,
  );

export const aggregateRecords = async (workspace: ReadingContext, input: AggregateRecordsInput) => {
  const { opened, query: selection } = await selectRecords(workspace, input);

  const groupings = input.groupBy.map((grouping) => {
    const target = requireField(opened, grouping.field);

    return { group: groupingOf(opened, target, grouping), target };
  });

  const query = {
    ...selection,
    groupBy: groupings.map(({ group }) => group),
    limit: input.limit,
    measures: input.measures.map((measure) => measureOf(opened, measure)),
    object: opened.binding,
    sort: input.sort,
  };

  const { rows, truncated } = await withRecordErrors(
    opened,
    async () => await opened.handle.reader.aggregate(query),
  );

  return {
    groups: rows,
    referenceLabels: await groupLabelsOf(
      opened,
      groupings.map(({ target }) => target),
      rows,
    ),
    truncated,
  };
};
