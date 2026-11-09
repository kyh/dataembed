/**
 * Aggregates of an object's records (`records.aggregate`): the records a filter (the call's, else
 * its view's) and search match, grouped and measured by the data source in one read-only statement
 * (`datasource/compile-aggregate.ts`); nothing is copied out to count. A group's keys are its
 * attributes' values, a reference's with the labels of the records they name.
 */
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type {
  AggregateGrouping,
  AggregateMeasure,
  AggregateRecordsInput,
  AggregateResult,
} from "@repo/contract/record/aggregate-schema";
import { isGroupable, isMeasurable } from "@repo/contract/record/aggregate-schema";

import type { AggregateGroup, AggregateMeasure as SourceMeasure } from "../datasource/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { AttributeRow } from "./dto";
import { badRequest } from "./errors";
import {
  definitionOf,
  openScope,
  referenceLabelsOf,
  requireAttribute,
  rowsQueryOf,
  run,
  sourceFilterOf,
} from "./records";
import { viewConfigFor } from "./views";

type Scope = Awaited<ReturnType<typeof openScope>>;

const columnOf = (target: AttributeRow) => {
  if (!hasLiveColumn(target)) {
    throw badRequest(`${target.label} no longer exists in the source table.`);
  }
  return target.columnName;
};

/** The attribute as groupings and measures check it, by its type's filter variant. */
const aggregatedOf = (target: AttributeRow) => ({
  ...target,
  filterVariant: definitionOf(target).filterVariant,
});

const groupingOf = (target: AttributeRow, { bucket }: AggregateGrouping): AggregateGroup => {
  if (!isGroupable(aggregatedOf(target))) {
    throw badRequest(
      `Records can't be grouped by ${target.label}: group by a text, number, date, checkbox, select or reference field.`,
    );
  }
  if (bucket !== undefined && definitionOf(target).filterVariant !== "date") {
    throw badRequest(`${target.label} isn't a date, so it can't be grouped by ${bucket}.`);
  }
  return { bucket: bucket ?? null, column: columnOf(target) };
};

const measureOf = (scope: Scope, measure: AggregateMeasure): SourceMeasure => {
  if (measure.fn === "count") {
    return measure;
  }
  const target = requireAttribute(scope, measure.attributeId);
  if (!isMeasurable(measure.fn, aggregatedOf(target))) {
    const takesDates = isMeasurable(measure.fn, { filterVariant: "date", isArray: false });
    throw badRequest(
      `${measure.fn} takes a number${takesDates ? " or a date" : ""} field; ${target.label} isn't one.`,
    );
  }
  return { column: columnOf(target), fn: measure.fn };
};

/**
 * The labels of the records a reference grouping's keys name, read as a list reads those of its
 * rows' references: each group stands as a row holding its keys.
 */
const groupLabelsOf = (
  scope: Scope,
  groupings: readonly AttributeRow[],
  groups: AggregateResult["groups"],
) => {
  const references = groupings.flatMap((target, index) =>
    target.type === "record_reference" ? [{ index, target }] : [],
  );
  if (references.length === 0) {
    return {};
  }
  const rows = groups.map((group): RecordRow => ({
    id: "",
    values: Object.fromEntries(
      references.map(({ index, target }) => [target.id, group.keys[index] ?? null]),
    ),
  }));
  return referenceLabelsOf(
    scope,
    rows,
    references.map(({ target }) => target),
  );
};

export const aggregateRecords = async (
  workspace: WorkspaceContext,
  input: AggregateRecordsInput,
): Promise<AggregateResult> => {
  const scope = await openScope(workspace, input.object);
  const view = input.viewId
    ? await viewConfigFor(workspace, input.viewId, scope.object.id, scope.attributes)
    : null;
  const groupings = input.groupBy.map((grouping) => {
    const target = requireAttribute(scope, grouping.attributeId);
    return { group: groupingOf(target, grouping), target };
  });
  const query = {
    ...rowsQueryOf(scope, sourceFilterOf(scope, input.filter ?? view?.filter ?? null), input),
    groupBy: groupings.map(({ group }) => group),
    limit: input.limit,
    measures: input.measures.map((measure) => measureOf(scope, measure)),
    object: scope.binding,
    sort: input.sort,
  };
  const { rows, truncated } = await run(scope, () => scope.handle.reader.aggregate(query));
  return {
    groups: rows,
    referenceLabels: await groupLabelsOf(
      scope,
      groupings.map(({ target }) => target),
      rows,
    ),
    truncated,
  };
};
