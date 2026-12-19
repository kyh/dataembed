import { z } from "zod";

import { selectOptionColorSchema } from "../field/field-schema.ts";
import { filterNameSchema, periodPresetSchema } from "./spec-filters.ts";
import {
  bindingKeySchema,
  columnSchema,
  dataRefSchema,
  numberFormatFields,
  numberSchema,
  seriesSchema,
} from "./ui-spec-refs.ts";

const DASHBOARD_LIMITS = {
  filterOptions: 30,
  kpis: 6,
  keyValues: 20,
  references: 5,
  series: 8,
  tableColumns: 12,
} as const;

const rowsKeySchema = bindingKeySchema.describe(
  "A rows binding: sql.query or savedQueries.run (its columns), records.aggregate (groups by field slug and as group1, group2…; measures by function, e.g. sum_amount, and as measure1, measure2…, in order) or records.list (each record's fields by slug)",
);

const labelSchema = z.string().trim().min(1).max(60);

const emptySchema = z.string().max(200).optional().describe("Shown when it has no rows");

const limitSchema = z
  .number()
  .int()
  .min(1)
  .max(100)
  .optional()
  .describe("Rows shown at most, in the binding's order");

const goodWhenSchema = z
  .enum(["up", "down"])
  .optional()
  .describe("Which way is good: down for costs or churn, colors the change; default up");

const trendSchema = z
  .strictObject({
    data: rowsKeySchema,
    x: columnSchema.describe("Its order: a date or a step"),
    y: columnSchema.describe("Its numbers"),
  })
  .describe("A small line of how it got here, under the number");

const kpiFields = {
  ...numberFormatFields,
  goodWhen: goodWhenSchema,
  label: labelSchema,
  previous: numberSchema
    .optional()
    .describe(
      "The same measure for the period before, to show the change; leave it out rather than guess",
    ),
  trend: trendSchema.optional(),
  value: numberSchema,
};

export const kpiNodeSchema = z
  .strictObject({ ...kpiFields, type: z.literal("kpi") })
  .describe("A headline number with its change from the period before and a small trend line");

export const kpisNodeSchema = z
  .strictObject({
    items: z
      .array(z.strictObject(kpiFields))
      .min(1)
      .max(DASHBOARD_LIMITS.kpis)
      .describe("Each a kpi without its type"),
    type: z.literal("kpis"),
  })
  .describe("A strip of headline numbers side by side: a dashboard's first row");

const filterOptionSchema = z.strictObject({
  label: labelSchema,
  value: z.string().trim().min(1).max(200),
});

export const periodFilterNodeSchema = z
  .strictObject({
    compare: z
      .boolean()
      .optional()
      .describe(
        "Default true: a Compare switch; while off, bindings that read previousStart or previousEnd aren't read and their changes hide",
      ),
    custom: z
      .boolean()
      .optional()
      .describe("Default true: the viewer may pick their own dates too"),
    default: periodPresetSchema.describe("What it shows at first"),
    label: labelSchema.optional(),
    name: filterNameSchema,
    presets: z
      .array(periodPresetSchema)
      .min(1)
      .max(10)
      .optional()
      .describe("The periods offered; default 7d, 30d, 90d, 12m"),
    type: z.literal("periodFilter"),
  })
  .describe(
    'A period the viewer picks, for every binding that reads it: { "$filter": "<name>", "at": "start" } in a filter\'s isBetween value, a SQL params entry',
  );

export const selectFilterNodeSchema = z
  .strictObject({
    default: z
      .union([
        z.string().max(200),
        z.array(z.string().max(200)).max(DASHBOARD_LIMITS.filterOptions),
      ])
      .optional()
      .describe("What it shows at first; default nothing chosen (every row)"),
    label: labelSchema,
    multiple: z.boolean().optional().describe("Default false; true lets the viewer pick several"),
    name: filterNameSchema,
    options: z
      .array(filterOptionSchema)
      .min(1)
      .max(DASHBOARD_LIMITS.filterOptions)
      .describe("What the viewer picks from, each a value and its label"),
    style: z
      .enum(["menu", "chips"])
      .optional()
      .describe("Default menu; chips lays a few options out in a row"),
    type: z.literal("selectFilter"),
  })
  .describe(
    'A choice the viewer makes, for every binding that reads it with { "$filter": "<name>" }: a value (several, as a list, when multiple). With nothing chosen a filter condition holding it is left out and a SQL param is null',
  );

export const keyValuesNodeSchema = z
  .strictObject({
    items: z
      .array(
        z.strictObject({
          ...numberFormatFields,
          label: labelSchema,
          value: z.union([z.string().max(500), z.number(), dataRefSchema]),
        }),
      )
      .min(1)
      .max(DASHBOARD_LIMITS.keyValues),
    type: z.literal("keyValues"),
  })
  .describe("Labels and their values in two columns: facts about one thing");

const tableColumnSchema = z.strictObject({
  ...numberFormatFields,
  column: columnSchema,
  label: labelSchema.optional().describe("Default the column's name"),
  show: z
    .enum(["text", "bar", "tag"])
    .optional()
    .describe("Default text; bar draws a number as a bar beside it, tag a text as a chip"),
});

export const tableNodeSchema = z
  .strictObject({
    columns: z
      .array(tableColumnSchema)
      .min(1)
      .max(DASHBOARD_LIMITS.tableColumns)
      .describe("In order; the first names each row"),
    data: rowsKeySchema,
    empty: emptySchema,
    limit: limitSchema,
    type: z.literal("table"),
  })
  .describe("Rows of a query as a table, a column per value, numbers formatted and right-aligned");

const referenceSchema = z.strictObject({
  label: labelSchema,
  value: z.number().describe("Where its line sits on the value axis: a target, a limit"),
});

const seriesListSchema = z.array(seriesSchema).min(1).max(DASHBOARD_LIMITS.series);

export const timeSeriesNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    data: rowsKeySchema,
    empty: emptySchema,
    forecastFrom: z
      .string()
      .max(40)
      .optional()
      .describe(
        "The x value from which the data is still in progress (this month): drawn dashed from there",
      ),
    kind: z.enum(["line", "area", "bar"]).optional().describe("Default line"),
    previous: z
      .strictObject({ column: columnSchema, data: rowsKeySchema })
      .optional()
      .describe(
        "The first series over the period before, row for row, drawn faint behind it: its binding reads the previous dates",
      ),
    references: z.array(referenceSchema).max(DASHBOARD_LIMITS.references).optional(),
    series: seriesListSchema,
    stacked: z
      .boolean()
      .optional()
      .describe("Areas or bars stack: the series are parts of one whole"),
    type: z.literal("timeSeries"),
    x: columnSchema.describe("Dates (YYYY-MM-DD or YYYY-MM), in order"),
  })
  .describe("Numbers over time as lines, areas or bars, with target lines and the period before");

export const smallMultiplesNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    by: columnSchema.describe("A small chart per value of it"),
    data: rowsKeySchema,
    empty: emptySchema,
    kind: z.enum(["line", "area", "bar"]).optional().describe("Default area"),
    type: z.literal("smallMultiples"),
    x: columnSchema.describe("Dates, in order"),
    y: columnSchema,
  })
  .describe(
    "One small chart per group on the same scale: each region's or rep's trend side by side",
  );

export const timelineNodeSchema = z
  .strictObject({
    data: rowsKeySchema,
    empty: emptySchema,
    end: columnSchema.describe("When each span ends: a date"),
    label: columnSchema.optional().describe("Text on each span"),
    lane: columnSchema.describe("Its row: a span per row of the lane"),
    start: columnSchema.describe("When each span starts: a date"),
    status: columnSchema.optional().describe("Colors each span by its value"),
    type: z.literal("timeline"),
  })
  .describe("Spans of time in lanes: projects, stages a deal sat in, outages");

export const barsNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    category: columnSchema.describe("A bar, or a group of bars, per value"),
    data: rowsKeySchema,
    empty: emptySchema,
    limit: limitSchema,
    orientation: z
      .enum(["horizontal", "vertical"])
      .optional()
      .describe("Default horizontal, which fits long labels"),
    series: seriesListSchema,
    stacked: z
      .boolean()
      .optional()
      .describe("Several series stack instead of standing side by side"),
    type: z.literal("bars"),
  })
  .describe("Numbers compared across categories as bars, one series or several");

export const leaderboardNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    data: rowsKeySchema,
    detail: columnSchema.optional().describe("A second line under each name"),
    empty: emptySchema,
    label: columnSchema.describe("Who or what each row is"),
    limit: limitSchema,
    type: z.literal("leaderboard"),
    value: columnSchema.describe("What ranks them, largest first"),
  })
  .describe("A ranked list: each row its rank, name, value and a bar of its share of the top");

export const dumbbellNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    category: columnSchema,
    data: rowsKeySchema,
    empty: emptySchema,
    from: seriesSchema.describe("The earlier value, a hollow dot"),
    limit: limitSchema,
    to: seriesSchema.describe("The later value, a solid dot"),
    type: z.literal("dumbbell"),
  })
  .describe("Two values per category joined by a line: before and after, plan and actual");

export const distributionNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    bins: z.number().int().min(3).max(50).optional().describe("A histogram's bars; default 12"),
    by: columnSchema.optional().describe("A box per value of it"),
    data: rowsKeySchema,
    empty: emptySchema,
    kind: z.enum(["histogram", "box"]).optional().describe("Default histogram"),
    type: z.literal("distribution"),
    value: columnSchema.describe("One number per row: a deal's size, a cycle's days"),
  })
  .describe("How values spread: a histogram of counts, or boxes of quartiles per group");

export const intervalsNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    category: columnSchema,
    data: rowsKeySchema,
    empty: emptySchema,
    high: columnSchema,
    limit: limitSchema,
    low: columnSchema,
    type: z.literal("intervals"),
    value: columnSchema.optional().describe("A dot inside the range: a median, an estimate"),
  })
  .describe("A range per category from low to high, with an optional dot: price bands, forecasts");

export const donutNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    category: columnSchema.describe("A slice per value"),
    data: rowsKeySchema,
    empty: emptySchema,
    total: labelSchema.optional().describe("Its total in the middle, under this label"),
    type: z.literal("donut"),
    value: columnSchema,
  })
  .describe("Parts of a whole as a ring, at most six slices read well, with a legend");

export const segmentedBarNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    category: columnSchema.describe("A segment per value"),
    colors: z
      .record(z.string().max(200), selectOptionColorSchema)
      .optional()
      .describe("A segment's color by its value: green for healthy, red for at risk"),
    data: rowsKeySchema,
    empty: emptySchema,
    type: z.literal("segmentedBar"),
    value: columnSchema,
  })
  .describe("Parts of a whole as one bar of segments with their shares: a split, counts by state");

export const treemapNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    category: columnSchema.describe("A tile per value"),
    data: rowsKeySchema,
    empty: emptySchema,
    group: columnSchema.optional().describe("Tiles nest and take a color per value of it"),
    type: z.literal("treemap"),
    value: columnSchema.describe("Each tile's area"),
  })
  .describe("Parts of a whole as nested tiles sized by value: many categories at once");

export const waterfallNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    category: columnSchema.describe("A step per row, in order"),
    data: rowsKeySchema,
    empty: emptySchema,
    total: labelSchema.optional().describe("Adds a last bar of the running total, so labeled"),
    type: z.literal("waterfall"),
    value: columnSchema.describe("Each step's change, up or down"),
  })
  .describe("How a total builds up from steps that add or take away: a bridge from start to end");

export const funnelNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    data: rowsKeySchema,
    empty: emptySchema,
    stage: columnSchema.describe("A step per row, in order"),
    type: z.literal("funnel"),
    value: columnSchema.describe("How many reached it"),
  })
  .describe("How many make it through each step, and the share kept from the one before");

export const flowNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    data: rowsKeySchema,
    empty: emptySchema,
    source: columnSchema.describe("Where each flow comes from"),
    target: columnSchema.describe("Where it goes"),
    type: z.literal("flow"),
    value: columnSchema.describe("How much moves"),
  })
  .describe("Amounts moving between stages or groups as bands (Sankey): lead source to outcome");

export const scatterNodeSchema = z
  .strictObject({
    by: columnSchema.optional().describe("Colors each dot by its value"),
    data: rowsKeySchema,
    empty: emptySchema,
    label: columnSchema.optional().describe("What each dot is, in its tooltip"),
    size: columnSchema.optional().describe("Sizes each dot by its number"),
    trend: z.boolean().optional().describe("A fitted straight line through the dots"),
    type: z.literal("scatter"),
    x: seriesSchema,
    xFormat: numberFormatFields.format,
    y: seriesSchema,
    yFormat: numberFormatFields.format,
  })
  .describe("Two numbers per row as dots, to see whether they move together");

export const heatmapNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    data: rowsKeySchema,
    empty: emptySchema,
    type: z.literal("heatmap"),
    value: columnSchema.describe("Shades each cell"),
    x: columnSchema,
    y: columnSchema,
  })
  .describe(
    "A grid of two categories, each cell shaded by its number: weekday by hour, stage by rep",
  );

export const cohortsNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    cohort: columnSchema.describe("Each cohort's row: when it started (2026-01)"),
    data: rowsKeySchema,
    empty: emptySchema,
    period: columnSchema.describe("Periods since it started: 0, 1, 2…"),
    type: z.literal("cohorts"),
    value: columnSchema.describe("What remains: a share (format percent) or a count"),
  })
  .describe("Retention by cohort: a row per start, a column per period since, cells shaded");

export const geoMapNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    data: rowsKeySchema,
    empty: emptySchema,
    region: columnSchema.describe(
      "Each row's place: a country's ISO code (US, DEU) or name on world, a state's code (CA) or name on us",
    ),
    scope: z.enum(["world", "us"]).optional().describe("Default world"),
    type: z.literal("geoMap"),
    value: columnSchema.describe("Shades each place"),
  })
  .describe(
    "Places shaded by a number on a map of the world or the US, with a ranked list beside it",
  );

export const pointMapNodeSchema = z
  .strictObject({
    ...numberFormatFields,
    data: rowsKeySchema,
    empty: emptySchema,
    label: columnSchema.optional().describe("What each point is, in its tooltip"),
    latitude: columnSchema,
    longitude: columnSchema,
    scope: z.enum(["world", "us"]).optional().describe("Default world"),
    size: columnSchema.optional().describe("Sizes each point by its number"),
    type: z.literal("pointMap"),
  })
  .describe("Points at latitude and longitude on a map: offices, customers, stores");
