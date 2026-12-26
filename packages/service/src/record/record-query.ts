import type { FilterVariant } from "@repo/contract/field/field-schema";
import type { FilterGroup, SortItem } from "@repo/contract/filter/filter-schema";
import type { SqlCondition } from "@repo/contract/filter/sql-condition";
import { isSqlCondition, sqlConditionProblem } from "@repo/contract/filter/sql-condition";
import type { ListRecordsInput } from "@repo/contract/record/record-schema";
import { db } from "@repo/db/drizzle-client";

import { assertTablePresent, liveColumnOf } from "../data-source/drift.ts";
import { badRequest, forbidden, tableChanged } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { definitionOf } from "../field/field-types.ts";
import { isSortable, tableName } from "../object/capabilities.ts";
import type { ObjectSchemaRows } from "../object/metadata.ts";
import { bindingOf, loadObjectSchema, resolveField } from "../object/metadata.ts";
import { DataSourceError } from "../postgres/errors.ts";
import type { ListQuery, SourceFilter } from "../postgres/source.ts";
import { viewConfigFor } from "../view/views.ts";
import type { ReadingContext } from "../workspace/workspace-context.ts";
import { assertConditionAllowed } from "./filter-operators.ts";
import type { OpenedObject } from "./open-object.ts";
import {
  clientErrorOf,
  liveFields,
  openObject,
  requireField,
  withRecordErrors,
} from "./open-object.ts";

const RECORD_COUNT_CAP = 10_000;

const COUNT_TIMEOUT_MS = 5000;

const SEARCH_COLUMN_LIMIT = 20;

const DEFAULT_TIME_ZONE = "UTC";

const SEARCHABLE_VARIANTS: ReadonlySet<FilterVariant> = new Set(["select", "text"]);

type FilterCondition = Exclude<FilterGroup["conditions"][number], SqlCondition>;

type SchemaRows = Pick<ObjectSchemaRows, "fields" | "object">;

const sourceConditionOf = (owner: SchemaRows, target: FieldRow, condition: FilterCondition) => {
  const column = liveColumnOf(owner, target);
  assertConditionAllowed(target, definitionOf(target).filterVariant, condition);

  return { column, operator: condition.operator, path: condition.path, value: condition.value };
};

const liveColumnNamed = (owner: SchemaRows, name: string) => {
  const row = owner.fields.find((candidate) => candidate.sourceColumn === name);

  if (!row) {
    throw tableChanged(
      `${tableName(owner.object)} has no column ${name}: a reference to it can't filter until a sync finds it again.`,
    );
  }

  return liveColumnOf(owner, row);
};

const relatedConditionOf = async (
  opened: OpenedObject,
  reference: FieldRow,
  condition: FilterCondition & { related: string },
  open: (objectId: string) => Promise<ObjectSchemaRows>,
) => {
  const link = reference.type === "record_reference" ? reference.config.reference : undefined;

  if (!link) {
    throw badRequest(`${reference.label} isn't a reference, so it has no related fields.`);
  }

  liveColumnOf(opened, reference);
  const rows = await open(link.targetObjectId);
  assertTablePresent(rows);

  if (rows.object.dataSourceId !== opened.object.dataSourceId) {
    throw badRequest(
      `${reference.label} points into another data source, so its fields can't filter ${opened.object.labelPlural.toLowerCase()}.`,
    );
  }

  const field = resolveField(rows.object.labelPlural, rows.fields, condition.related);

  return {
    condition: sourceConditionOf(rows, field, condition),
    on: link.columns.map((column, index) => ({
      column: liveColumnNamed(opened, column),
      target: liveColumnNamed(rows, link.targetColumns[index] ?? ""),
    })),
    target: bindingOf(rows.object, rows.fields),
  };
};

const sqlSourceConditionOf = (condition: SqlCondition) => {
  const problem = sqlConditionProblem(condition.sql);

  if (problem !== null) {
    throw badRequest(problem);
  }

  return { sql: condition.sql };
};

export const sourceFilterOf = async (opened: OpenedObject, filter: FilterGroup | null) => {
  if (!filter || filter.conditions.length === 0) {
    return null;
  }

  const schemas = new Map<string, Promise<ObjectSchemaRows>>();

  const open = async (objectId: string) => {
    const opening =
      schemas.get(objectId) ?? loadObjectSchema(db, opened.workspace.workspaceId, objectId);

    schemas.set(objectId, opening);

    return await opening;
  };

  const conditions = await Promise.all(
    filter.conditions.map(async (condition) => {
      if (isSqlCondition(condition)) {
        if (opened.workspace.role === "visitor") {
          throw forbidden("The public demo takes no SQL conditions: filter by a field.");
        }

        return sqlSourceConditionOf(condition);
      }

      const target = requireField(opened, condition.field);
      const { related } = condition;

      return related === undefined
        ? sourceConditionOf(opened, target, condition)
        : await relatedConditionOf(opened, target, { ...condition, related }, open);
    }),
  );

  return { conditions, join: filter.join } satisfies SourceFilter;
};

export const sourceSortsOf = (opened: OpenedObject, sorts: readonly SortItem[]) =>
  sorts.map((sort) => {
    const target = requireField(opened, sort.field);
    const column = liveColumnOf(opened, target);

    if (!isSortable(target)) {
      throw badRequest(
        `${target.label} can't be sorted: ${definitionOf(target).label} fields don't sort.`,
      );
    }

    return { column, direction: sort.direction };
  });

export const searchColumnsOf = (opened: OpenedObject) =>
  liveFields(opened.fields)
    .filter((row) => !row.isArray && SEARCHABLE_VARIANTS.has(definitionOf(row).filterVariant))
    .slice(0, SEARCH_COLUMN_LIMIT)
    .map((row) => row.sourceColumn);

type RowsQuery = Pick<ListQuery, "filter" | "now" | "search" | "timeZone">;

type PageQuery = Pick<ListQuery, "cursor" | "limit" | "select" | "sorts">;

export const rowsQueryOf = (
  opened: OpenedObject,
  filter: SourceFilter | null,
  input: { search?: string; timeZone?: string },
) => {
  const searchText = (input.search ?? "").trim();

  return {
    filter,
    now: new Date(),
    search: searchText ? { columns: searchColumnsOf(opened), text: searchText } : null,
    timeZone: input.timeZone ?? DEFAULT_TIME_ZONE,
  };
};

export const pageOf = async (opened: OpenedObject, query: RowsQuery, page: PageQuery) =>
  await withRecordErrors(
    opened,
    async () => await opened.handle.reader.list({ ...query, ...page, object: opened.binding }),
  );

const countOrNone = async (opened: OpenedObject, query: RowsQuery) => {
  try {
    return await opened.handle.reader.count(
      { ...query, object: opened.binding },
      { cap: RECORD_COUNT_CAP, timeoutMs: COUNT_TIMEOUT_MS },
    );
  } catch (error) {
    if (error instanceof DataSourceError && error.code === "timeout") {
      return null;
    }

    throw clientErrorOf(opened, error);
  }
};

export const pageAndCount = async (opened: OpenedObject, query: RowsQuery, page: PageQuery) =>
  await Promise.all([pageOf(opened, query, page), countOrNone(opened, query)]);

export const groupConditionOf = (
  opened: OpenedObject,
  group: NonNullable<ListRecordsInput["group"]>,
) => {
  const target = requireField(opened, group.field);

  if (definitionOf(target).filterVariant !== "select") {
    throw badRequest(`group takes a select field; ${target.label} isn't one.`);
  }

  const values = (target.config.options ?? []).map((option) => option.value);
  let condition: FilterGroup["conditions"][number];

  if (group.value !== null) {
    condition = { field: target.id, operator: "eq", value: group.value };
  } else if (values.length === 0) {
    condition = { field: target.id, operator: "isEmpty", value: "" };
  } else {
    condition = { field: target.id, operator: "notInArray", value: values };
  }

  return { conditions: [condition], join: "and" } satisfies FilterGroup;
};

export const bothFilters = (first: SourceFilter | null, second: SourceFilter | null) =>
  first && second ? { conditions: [first, second], join: "and" as const } : (first ?? second);

type Selection = Pick<
  ListRecordsInput,
  "filter" | "dateRange" | "object" | "search" | "timeZone" | "viewId"
>;

/** The same selection drives pages and measures. A caller's filter replaces the view's; a date range only restricts it. */
export const selectRecords = async (workspace: ReadingContext, input: Selection) => {
  const opened = await openObject(workspace, input.object);

  const view =
    input.viewId === undefined
      ? null
      : await viewConfigFor(workspace, input.viewId, opened.object.id, opened.fields);

  let filter: SourceFilter | null = await sourceFilterOf(
    opened,
    input.filter ?? view?.filter ?? null,
  );

  if (input.dateRange) {
    const { field, from, to } = input.dateRange;
    const target = requireField(opened, field);

    if (definitionOf(target).filterVariant !== "date") {
      throw badRequest("Choose a date or timestamp for the date range.");
    }

    filter = bothFilters(
      filter,
      await sourceFilterOf(opened, {
        conditions: [{ field: target.id, operator: "isBetween", value: [from, to] }],
        join: "and",
      }),
    );
  }

  return { opened, query: rowsQueryOf(opened, filter, input), sorts: view?.sorts ?? [] };
};
