import { attributeRef } from "@repo/contract/crm/attribute-ref";
import { aggregateFunctionSchema, timeBucketSchema } from "@repo/contract/record/aggregate-schema";
import { chartKindSchema } from "@repo/contract/record/aggregate-series";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

/** What a chart groups by: one value per record, compared as a filter compares it. */
export const CHART_GROUP_TYPES = [
  "text",
  "number",
  "currency",
  "rating",
  "checkbox",
  "date",
  "timestamp",
  "select",
  "email",
  "phone",
  "url",
  "record_reference",
] as const;

export const CHART_MEASURE_TYPES = ["number", "currency", "rating"] as const;

export const chartOptions = z.object({
  bucket: timeBucketSchema
    .default("month")
    .describe("How a date field groups: by day, week, month, quarter or year"),
  groupBy: attributeRef({ types: CHART_GROUP_TYPES }).describe(
    "The field whose values are the chart's bars, points or slices",
  ),
  kind: chartKindSchema.default("bar"),
  measure: attributeRef({ types: CHART_MEASURE_TYPES })
    .optional()
    .describe("The number field sum, avg, min and max measure"),
  measureFn: aggregateFunctionSchema
    .default("count")
    .describe("count the records, or the sum, avg, min or max of measure"),
});

export type ChartOptions = z.output<typeof chartOptions>;

export const documentsOptions = z.object({});

export const manifest = definePluginManifest({
  category: "views",
  contributes: {
    viewTypes: [
      {
        description:
          "Records as rows and fields as columns: sort, filter, resize, pin and edit in place.",
        icon: "table",
        id: "table",
        options: z.object({}),
        title: "Table",
      },
      {
        description:
          "The records the view's filters match, counted or measured per value of a field, as a bar, line, area or pie chart.",
        icon: "chart-line",
        id: "chart",
        options: chartOptions,
        title: "Chart",
      },
      {
        description:
          "Each record as a card that expands to its fields as JSON, filtered and sorted like the view.",
        icon: "braces",
        id: "documents",
        options: documentsOptions,
        title: "Documents",
      },
    ],
  },
  description:
    "Show an object's records as a table you can sort, filter and edit in place, as a chart, or as JSON documents.",
  icon: "table",
  id: "core-views",
  name: "Table, chart and documents views",
  tier: "core",
});
