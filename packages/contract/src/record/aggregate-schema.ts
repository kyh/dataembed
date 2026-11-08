/**
 * Aggregates of an object's records (`records.aggregate`): the records a filter and search match,
 * grouped by up to two attributes (a date by its day, week, month, quarter or year) and measured
 * per group: counted, or an attribute summed, averaged, or its least or most. What charts and
 * stats show.
 */
import { z } from "zod";

import { filterGroupSchema, sortDirectionSchema } from "../crm/filter-schema";
import { attributeRefSchema, objectRefSchema } from "../crm/ref-schema";
import { listRecordsInput, referenceLabelsSchema } from "./record-schema";

export const AGGREGATE_FUNCTIONS = ["count", "sum", "avg", "min", "max"] as const;
export const aggregateFunctionSchema = z.enum(AGGREGATE_FUNCTIONS);
export type AggregateFunction = z.infer<typeof aggregateFunctionSchema>;

/** Calendar units a date groups by; a week starts on Monday. */
export const TIME_BUCKETS = ["day", "week", "month", "quarter", "year"] as const;
export const timeBucketSchema = z.enum(TIME_BUCKETS);
export type TimeBucket = z.infer<typeof timeBucketSchema>;

export const MAX_AGGREGATE_GROUPINGS = 2;
export const MAX_AGGREGATE_MEASURES = 5;
/** Most groups one call returns. */
export const MAX_AGGREGATE_GROUPS = 500;

export const aggregateGroupingSchema = z.object({
  attributeId: attributeRefSchema,
  bucket: timeBucketSchema
    .optional()
    .describe("For a date: group by its day, week, month, quarter or year"),
});
export type AggregateGrouping = z.infer<typeof aggregateGroupingSchema>;

export const aggregateMeasureSchema = z.discriminatedUnion("fn", [
  z.object({ fn: z.literal("count") }),
  z.object({
    attributeId: attributeRefSchema.describe("A number (sum, avg, min, max) or a date (min, max)"),
    fn: z.enum(["sum", "avg", "min", "max"]),
  }),
]);
export type AggregateMeasure = z.infer<typeof aggregateMeasureSchema>;

export const aggregateSortSchema = z.object({
  by: z.enum(["group", "measure"]).describe("The groups' values, or the first measure"),
  direction: sortDirectionSchema,
});
export type AggregateSort = z.infer<typeof aggregateSortSchema>;

export const aggregateRecordsInput = z.object({
  filter: filterGroupSchema.optional(),
  groupBy: z
    .array(aggregateGroupingSchema)
    .max(MAX_AGGREGATE_GROUPINGS)
    .default([])
    .describe("Attributes to group by; none measures every matching record as one group"),
  limit: z.number().int().min(1).max(MAX_AGGREGATE_GROUPS).default(100),
  measures: z
    .array(aggregateMeasureSchema)
    .min(1)
    .max(MAX_AGGREGATE_MEASURES)
    .default([{ fn: "count" }]),
  object: objectRefSchema,
  search: listRecordsInput.shape.search,
  sort: aggregateSortSchema.default({ by: "group", direction: "asc" }),
  timeZone: listRecordsInput.shape.timeZone,
  viewId: listRecordsInput.shape.viewId,
});
export type AggregateRecordsInput = z.infer<typeof aggregateRecordsInput>;

/** A group's value of one grouping: a bucket's first day is `YYYY-MM-DD`, a reference its id. */
export const aggregateKeySchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type AggregateKey = z.infer<typeof aggregateKeySchema>;

/** A measure's value: a number, or its text when a number would lose precision (a big sum). */
export const aggregateValueSchema = z.union([z.number(), z.string(), z.null()]);
export type AggregateValue = z.infer<typeof aggregateValueSchema>;

export const aggregateGroupSchema = z.object({
  /** One per grouping, in `groupBy`'s order. */
  keys: z.array(aggregateKeySchema),
  /** One per measure, in `measures`' order. */
  values: z.array(aggregateValueSchema),
});
export type AggregateGroup = z.infer<typeof aggregateGroupSchema>;

export const aggregateResultSchema = z.object({
  groups: z.array(aggregateGroupSchema),
  /** Labels of the records a reference grouping's keys name. */
  referenceLabels: referenceLabelsSchema,
  /** More groups matched than `limit`. */
  truncated: z.boolean(),
});
export type AggregateResult = z.infer<typeof aggregateResultSchema>;
