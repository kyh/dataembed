import { findRef } from "../field/field-ref.ts";
import type { Field, SelectOption } from "../field/field-schema.ts";
import type {
  AggregateGrouping,
  AggregateMeasure,
  AggregateResult,
  AggregateSort,
} from "../record/aggregate-schema.ts";
import type { FormatValue } from "../record/aggregate-series.ts";
import { keyLabel, plotted } from "../record/aggregate-series.ts";
import type { DataRecord, ReferenceLabels } from "../record/record-schema.ts";
import { referenceIdOf, referenceLabelOf } from "../record/record-schema.ts";
import type { SqlResult } from "../sql/sql-schema.ts";
import type { JsonValue } from "../value/value-schema.ts";
import { isBoolean, isNumber, isText } from "../value/value-schema.ts";

/** One value in a rows node's table. */
export type RowCell = boolean | number | string | null;

export type SpecRow = Readonly<Record<string, RowCell>>;

/**
 * What a rows binding answered, as a table every rows node reads alike: its columns by name, its
 * rows, and for a select column its options, so a node can color a value with its chip's color.
 */
export interface SpecRows {
  columns: readonly string[];
  options: Readonly<Record<string, readonly SelectOption[]>>;
  rows: readonly SpecRow[];
  /** More rows matched than it read. */
  truncated: boolean;
}

const NUMERIC_TYPES = new Set(["float4", "float8", "int2", "int4", "int8", "numeric", "oid"]);

const sqlCellOf = (text: string | null, type: string) => {
  if (text === null) {
    return null;
  }

  if (NUMERIC_TYPES.has(type)) {
    const number = Number(text);

    return Number.isFinite(number) ? number : text;
  }

  if (type === "bool") {
    return text === "t";
  }

  return text;
};

/** A query's rows by column name, its numbers and booleans read from Postgres's text. */
export const rowsOfSql = (result: SqlResult) =>
  ({
    columns: result.columns.map((column) => column.name),
    options: {},
    rows: result.rows.map((row) =>
      Object.fromEntries<RowCell>(
        result.columns.map(
          (column, at) =>
            [column.name, sqlCellOf(row[at] ?? null, column.type)] satisfies [string, RowCell],
        ),
      ),
    ),
    truncated: result.truncated,
  }) satisfies SpecRows;

const measureColumnOf = (measure: AggregateMeasure, fields: readonly Field[]) =>
  measure.fn === "count"
    ? "count"
    : `${measure.fn}_${findRef(fields, measure.field)?.slug ?? measure.field}`;

const optionsOfField = (field: Field | null | undefined) =>
  field?.config.options !== undefined && (field.type === "select" || field.type === "multi_select")
    ? field.config.options
    : undefined;

const optionRank = (options: readonly SelectOption[] | undefined, value: RowCell) => {
  const at = options?.findIndex((option) => option.label === value || option.value === value) ?? -1;

  return at === -1 ? Number.POSITIVE_INFINITY : at;
};

/**
 * Each group of an aggregate as a row: a column per grouping, named by its field's slug (a bucket's
 * as `close_date_month`) and holding its label (an option's, a reference's, a bucket's), and a
 * column per measure. Groups of a select sorted by group keep the options' order, as its chips do.
 */
export const rowsOfAggregate = (
  result: AggregateResult,
  {
    fields,
    format,
    groupBy,
    measures,
    sort,
  }: {
    fields: readonly Field[];
    format: FormatValue;
    groupBy: readonly AggregateGrouping[];
    measures: readonly AggregateMeasure[];
    sort: AggregateSort;
  },
) => {
  const groupings = groupBy.map(({ bucket, field: ref }) => {
    const field = findRef(fields, ref) ?? null;

    const slug = field?.slug ?? ref;

    return { bucket, column: bucket === undefined ? slug : `${slug}_${bucket}`, field };
  });

  const measureColumns = measures.map((measure) => measureColumnOf(measure, fields));

  const rows = result.groups.map((group) =>
    Object.fromEntries<RowCell>([
      ...groupings.map(
        (grouping, at) =>
          [
            grouping.column,
            keyLabel(grouping, group.keys[at] ?? null, result.referenceLabels, format),
          ] satisfies [string, RowCell],
      ),
      ...groupings.map(
        (grouping, at) =>
          [
            `group${String(at + 1)}`,
            keyLabel(grouping, group.keys[at] ?? null, result.referenceLabels, format),
          ] satisfies [string, RowCell],
      ),
      ...measureColumns.map(
        (column, at) => [column, plotted(group.values[at])] satisfies [string, RowCell],
      ),
      ...measureColumns.map(
        (_, at) =>
          [`measure${String(at + 1)}`, plotted(group.values[at])] satisfies [string, RowCell],
      ),
    ]),
  );

  const [first] = groupings;
  const firstOptions = first?.bucket === undefined ? optionsOfField(first?.field) : undefined;

  const ordered =
    first === undefined || firstOptions === undefined || sort.by !== "group"
      ? rows
      : rows.toSorted((left, right) => {
          const order =
            optionRank(firstOptions, left[first.column] ?? null) -
            optionRank(firstOptions, right[first.column] ?? null);

          return sort.direction === "desc" ? -order : order;
        });

  return {
    columns: [...groupings.map((grouping) => grouping.column), ...measureColumns],
    options: Object.fromEntries(
      groupings.flatMap((grouping) => {
        const options = grouping.bucket === undefined ? optionsOfField(grouping.field) : undefined;

        return options === undefined ? [] : [[grouping.column, options]];
      }),
    ),
    rows: ordered,
    truncated: result.truncated,
  } satisfies SpecRows;
};

const labelOfOption = (field: Field, value: JsonValue) =>
  optionsOfField(field)?.find((option) => option.value === value)?.label ??
  (isText(value) ? value : JSON.stringify(value));

const recordCellOf = (
  field: Field,
  value: JsonValue | undefined,
  labels: ReferenceLabels,
  format: FormatValue,
) => {
  if (value === undefined || value === null) {
    return null;
  }

  const target = field.config.reference?.targetObjectId;

  if (target !== undefined) {
    const id = referenceIdOf(value);

    return id === null ? null : referenceLabelOf(labels, target, id);
  }

  switch (field.filterVariant) {
    case "number": {
      const number = Number(value);

      return Number.isFinite(number) ? number : format(field, value);
    }

    case "boolean": {
      return isBoolean(value) ? value : format(field, value);
    }

    case "select": {
      return labelOfOption(field, value);
    }

    case "multiSelect": {
      return Array.isArray(value)
        ? value.map((entry) => labelOfOption(field, entry)).join(", ")
        : labelOfOption(field, value);
    }

    case "date": {
      return isText(value) ? value : format(field, value);
    }

    default: {
      return isText(value) ? value : format(field, value);
    }
  }
};

/**
 * A page of records as rows: `id`, then a column per field by its slug, holding a number, a
 * boolean, a date's text, or the label of an option or a reference.
 */
export const rowsOfRecords = (
  records: readonly DataRecord[],
  {
    fields,
    format,
    referenceLabels,
    truncated,
  }: {
    fields: readonly Field[];
    format: FormatValue;
    referenceLabels: ReferenceLabels;
    truncated: boolean;
  },
) => {
  const shown = fields.filter((field) => !field.missing);

  return {
    columns: ["id", ...shown.map((field) => field.slug)],
    options: Object.fromEntries(
      shown.flatMap((field) => {
        const options = optionsOfField(field);

        return options === undefined ? [] : [[field.slug, options]];
      }),
    ),
    rows: records.map((record) =>
      Object.fromEntries<RowCell>([
        ["id", record.id] satisfies [string, RowCell],
        ...shown.map(
          (field) =>
            [
              field.slug,
              recordCellOf(field, record.values[field.id], referenceLabels, format),
            ] satisfies [string, RowCell],
        ),
      ]),
    ),
    truncated,
  } satisfies SpecRows;
};

/** A cell as a number, when it is one or its text reads as one; null otherwise. */
export const numberAt = (row: SpecRow, column: string) => {
  const cell = row[column];

  if (cell === undefined || cell === null) {
    return null;
  }

  if (isNumber(cell)) {
    return Number.isFinite(cell) ? cell : null;
  }

  if (isText(cell) && cell.trim() !== "") {
    const number = Number(cell);

    return Number.isFinite(number) ? number : null;
  }

  return null;
};

/** A cell as text: empty for null. */
export const textAt = (row: SpecRow, column: string) => {
  const cell = row[column];

  if (cell === null || cell === undefined) {
    return "";
  }

  if (isBoolean(cell)) {
    return cell ? "Yes" : "No";
  }

  return String(cell);
};

/** The option a cell names in its column, by label or value: what colors its chip, bar or slice. */
export const optionAt = (rows: SpecRows, column: string, cell: RowCell) =>
  rows.options[column]?.find((option) => option.label === cell || option.value === cell);

/** Rows as plain objects under `rows`: the answer a dataRef path such as `rows.0.won` reads. */
export const rowsAnswerOf = (rows: SpecRows) => ({ rows: rows.rows.map((row) => ({ ...row })) });
