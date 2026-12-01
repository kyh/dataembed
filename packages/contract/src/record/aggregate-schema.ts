import { z } from "zod";

import { fieldRefSchema } from "../field/field-ref.ts";
import type { FilterVariant } from "../field/field-schema.ts";
import { filterGroupSchema, sortDirectionSchema } from "../filter/filter-schema.ts";
import { objectRefSchema } from "../object/object-ref.ts";
import { listRecordsInput, referenceLabelsSchema } from "./record-schema.ts";

export const AGGREGATE_FUNCTIONS = ["count", "sum", "avg", "min", "max"] as const;
export const aggregateFunctionSchema = z.enum(AGGREGATE_FUNCTIONS);

export type AggregateFunction = z.infer<typeof aggregateFunctionSchema>;

export const AGGREGATE_FUNCTION_LABELS: Readonly<Record<AggregateFunction, string>> = {
  avg: "Average",
  count: "Count",
  max: "Max",
  min: "Min",
  sum: "Sum",
};

/** A week starts on Monday. */
export const TIME_BUCKETS = ["day", "week", "month", "quarter", "year"] as const;
export const timeBucketSchema = z.enum(TIME_BUCKETS);

export type TimeBucket = z.infer<typeof timeBucketSchema>;

export const MAX_AGGREGATE_GROUPINGS = 2;
export const MAX_AGGREGATE_MEASURES = 5;
export const MAX_AGGREGATE_GROUPS = 500;

export interface AggregatedField {
  config: { reference?: { columns: readonly string[] } };
  filterVariant: FilterVariant | null;
  isArray: boolean;
  type: string;
}

const GROUPABLE_VARIANTS: ReadonlySet<FilterVariant> = new Set([
  "boolean",
  "date",
  "number",
  "select",
  "text",
]);

export const isGroupable = (field: AggregatedField) => {
  if (field.isArray) {
    return false;
  }

  return field.type === "record_reference"
    ? field.config.reference?.columns.length === 1
    : field.filterVariant !== null && GROUPABLE_VARIANTS.has(field.filterVariant);
};

export const isMeasurable = (
  fn: Exclude<AggregateFunction, "count">,
  field: Pick<AggregatedField, "filterVariant" | "isArray">,
) =>
  !field.isArray &&
  (field.filterVariant === "number" ||
    ((fn === "min" || fn === "max") && field.filterVariant === "date"));

const aggregateGroupingSchema = z.object({
  bucket: timeBucketSchema
    .optional()
    .describe("For a date: group by its day, week, month, quarter or year"),
  field: fieldRefSchema,
});

export type AggregateGrouping = z.infer<typeof aggregateGroupingSchema>;

const aggregateMeasureSchema = z.discriminatedUnion("fn", [
  z.object({ fn: z.literal("count") }),
  z.object({
    field: fieldRefSchema.describe("A number (sum, avg, min, max) or a date (min, max)"),
    fn: z.enum(["sum", "avg", "min", "max"]).describe("What to compute over field"),
  }),
]);

export type AggregateMeasure = z.infer<typeof aggregateMeasureSchema>;

const aggregateSortSchema = z.object({
  by: z.enum(["group", "measure"]).describe("The groups' values, or the first measure"),
  direction: sortDirectionSchema,
});

export type AggregateSort = z.infer<typeof aggregateSortSchema>;

export const aggregateRecordsInput = z.object({
  filter: filterGroupSchema
    .optional()
    .describe("Only the records matching it (default: all, or the view's filter with viewId)"),
  groupBy: z
    .array(aggregateGroupingSchema)
    .max(MAX_AGGREGATE_GROUPINGS)
    .default([])
    .describe("Fields to group by; none measures every matching record as one group"),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_AGGREGATE_GROUPS)
    .default(100)
    .describe("Most groups to answer; truncated says whether more were left out"),
  measures: z
    .array(aggregateMeasureSchema)
    .min(1)
    .max(MAX_AGGREGATE_MEASURES)
    .default([{ fn: "count" }])
    .describe(
      'What each group answers, in order, e.g. [{ "fn": "count" }, { "fn": "sum", "attributeId": "amount" }]',
    ),
  object: objectRefSchema,
  search: listRecordsInput.shape.search,
  sort: aggregateSortSchema
    .default({ by: "group", direction: "asc" })
    .describe("The order of the groups"),
  timeZone: listRecordsInput.shape.timeZone,
  viewId: listRecordsInput.shape.viewId.describe(
    "A view of the object, by its id as objects_get lists it: its filter applies when filter is left out",
  ),
});

export type AggregateRecordsInput = z.infer<typeof aggregateRecordsInput>;

export type AggregateRecordsQuery = z.input<typeof aggregateRecordsInput>;

/** A bucket's first day is `YYYY-MM-DD`, a reference its id. */
export const aggregateKeySchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export type AggregateKey = z.infer<typeof aggregateKeySchema>;

/** Text when a number would lose precision (a big sum). */
export const aggregateValueSchema = z.union([z.number(), z.string(), z.null()]);

export type AggregateValue = z.infer<typeof aggregateValueSchema>;

const aggregateGroupSchema = z.object({
  keys: z.array(aggregateKeySchema),
  values: z.array(aggregateValueSchema),
});

export const aggregateResultSchema = z.object({
  groups: z.array(aggregateGroupSchema),
  referenceLabels: referenceLabelsSchema,
  truncated: z.boolean(),
});

export type AggregateResult = z.infer<typeof aggregateResultSchema>;
