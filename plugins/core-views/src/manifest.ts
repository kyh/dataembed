import { fieldRef } from "@repo/contract/field/field-ref";
import { aggregateFunctionSchema, timeBucketSchema } from "@repo/contract/record/aggregate-schema";
import { chartKindSchema } from "@repo/contract/record/aggregate-series";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

/**
 * What a chart groups by: one value per record, compared as a filter compares it. Those whose
 * values repeat come first, since a new chart starts on the first type its object has.
 */
export const CHART_GROUP_TYPES = [
  "select",
  "date",
  "timestamp",
  "checkbox",
  "rating",
  "record_reference",
  "text",
  "number",
  "currency",
  "email",
  "phone",
  "url",
] as const;

export const CHART_MEASURE_TYPES = ["number", "currency", "rating"] as const;

export const chartOptions = z.object({
  bucket: timeBucketSchema
    .default("month")
    .describe("How a date field groups: by day, week, month, quarter or year"),
  groupBy: fieldRef({ types: CHART_GROUP_TYPES }).describe(
    "The field whose values are the chart's bars, points or slices",
  ),
  kind: chartKindSchema.default("bar"),
  measure: fieldRef({ types: CHART_MEASURE_TYPES })
    .optional()
    .describe("The number field sum, avg, min and max measure"),
  measureFn: aggregateFunctionSchema
    .default("count")
    .describe("count the records, or the sum, avg, min or max of measure"),
});

export type ChartOptions = z.output<typeof chartOptions>;

/** What colors a dot: a select's options have colors. */
export const DOT_COLOR_TYPES = ["select"];

export const DOT_SIZE_TYPES = ["number", "currency"];

export const DOT_DATE_TYPES = ["date", "timestamp"];

const colorBy = fieldRef({ types: DOT_COLOR_TYPES })
  .optional()
  .describe("The select whose option colors each dot; the first select when left out");

export const mapOptions = z.object({
  colorBy,
  latitude: fieldRef({ names: ["latitude", "lat"], types: ["number"] }).describe(
    "Degrees north, -90 to 90",
  ),
  longitude: fieldRef({ names: ["longitude", "lng", "lon", "long"], types: ["number"] }).describe(
    "Degrees east, -180 to 180",
  ),
  sizeBy: fieldRef({ types: DOT_SIZE_TYPES })
    .optional()
    .describe("The number that sets how large a dot is; one size when left out"),
});

export const timelineOptions = z.object({
  colorBy,
  dateField: fieldRef({ types: DOT_DATE_TYPES }).describe("The date that places each record"),
});

export const QUEUE_DECIDE_TYPES = ["select"];

export const queueOptions = z.object({
  decideBy: fieldRef({ types: QUEUE_DECIDE_TYPES }).describe(
    "The select each record waits on: its options are the buttons, and picking one shows the next record",
  ),
});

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
        description: "Each record as a dot where it is, colored by a select and sized by a number.",
        icon: "map-pin",
        id: "map",
        options: mapOptions,
        title: "Map",
        when: { fieldTypes: ["number"] },
      },
      {
        description:
          "Each record as a dot on its date, stacked by day up to decade, colored by a select.",
        icon: "calendar-clock",
        id: "timeline",
        options: timelineOptions,
        title: "Timeline",
        when: { fieldTypes: DOT_DATE_TYPES },
      },
      {
        description:
          "One record at a time, with a button for each answer: pick one and the next record shows.",
        icon: "list-checks",
        id: "queue",
        options: queueOptions,
        title: "Queue",
        when: { fieldTypes: QUEUE_DECIDE_TYPES },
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
    "Show an object's records as a table you can sort, filter and edit in place, on a map or a timeline, one at a time, as a chart, or as JSON documents.",
  icon: "table",
  id: "core-views",
  name: "Core views",
  tier: "core",
});
