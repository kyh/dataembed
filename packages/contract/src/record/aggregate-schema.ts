import { z } from "zod";

import type { FilterVariant } from "../crm/attribute-schema";
import { filterGroupSchema, sortDirectionSchema } from "../crm/filter-schema";
import { attributeRefSchema, objectRefSchema } from "../crm/ref-schema";
import { listRecordsInput, referenceLabelsSchema } from "./record-schema";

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

export interface AggregatedAttribute {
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

export const isGroupable = (attribute: AggregatedAttribute) => {
  if (attribute.isArray) {
    return false;
  }

  return attribute.type === "record_reference"
    ? attribute.config.reference?.columns.length === 1
    : attribute.filterVariant !== null && GROUPABLE_VARIANTS.has(attribute.filterVariant);
};

export const isMeasurable = (
  fn: Exclude<AggregateFunction, "count">,
  attribute: Pick<AggregatedAttribute, "filterVariant" | "isArray">,
) =>
  !attribute.isArray &&
  (attribute.filterVariant === "number" ||
    ((fn === "min" || fn === "max") && attribute.filterVariant === "date"));

const aggregateGroupingSchema = z.object({
  attributeId: attributeRefSchema,
  bucket: timeBucketSchema
    .optional()
    .describe("For a date: group by its day, week, month, quarter or year"),
});

export type AggregateGrouping = z.infer<typeof aggregateGroupingSchema>;

const aggregateMeasureSchema = z.discriminatedUnion("fn", [
  z.object({ fn: z.literal("count") }),
  z.object({
    attributeId: attributeRefSchema.describe("A number (sum, avg, min, max) or a date (min, max)"),
    fn: z.enum(["sum", "avg", "min", "max"]).describe("What to compute over attributeId"),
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
