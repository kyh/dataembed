import { z } from "zod";

import type { JsonObject, JsonValue } from "../value/value-schema.ts";
import { isText, jsonObjectSchema } from "../value/value-schema.ts";
import type { PlaceId } from "./places.ts";
import { placeIdSchema } from "./places.ts";
import type { PeriodPart } from "./spec-filters.ts";
import type { DataBinding, UiNodeType, UiSpec } from "./ui-spec.ts";
import { uiNodeSchema } from "./ui-spec.ts";

/**
 * A spec that shows one node of the catalog at work, over the sample database's companies,
 * people and deals. A record page's example shows on a record of `object`.
 */
export type UiSpecExample =
  | { object: string; place: "record.side" | "record.tabs"; spec: UiSpec }
  | { place: Exclude<PlaceId, "record.side" | "record.tabs">; spec: UiSpec };

const deals = {
  input: { limit: 5, object: "deals" },
  procedure: "records.list",
} satisfies DataBinding;

const dealsOfThisCompany = {
  input: {
    filter: { conditions: [{ field: "company", operator: "eq", value: { $context: "recordId" } }] },
    limit: 5,
    object: "deals",
  },
  procedure: "records.list",
} satisfies DataBinding;

const wonValue = {
  input: {
    filter: { conditions: [{ field: "stage", operator: "eq", value: "won" }] },
    measures: [{ field: "amount", fn: "sum" }],
    object: "deals",
  },
  procedure: "records.aggregate",
} satisfies DataBinding;

const thisRecord = {
  input: { object: { $context: "object" }, recordId: { $context: "recordId" } },
  procedure: "records.get",
} satisfies DataBinding;

const SAMPLE = "Sales sample";

const sql = (text: string, params?: JsonValue[]) => {
  const input: JsonObject =
    params === undefined
      ? { dataSource: SAMPLE, sql: text }
      : { dataSource: SAMPLE, params, sql: text };

  return { input, procedure: "sql.query" } satisfies DataBinding;
};

const dealsByMonth = sql(
  "SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month, count(*) AS deals, sum(amount) AS value FROM deals GROUP BY 1 ORDER BY 1",
);

const wonIn = (from: PeriodPart, to: PeriodPart) =>
  sql(
    "SELECT coalesce(sum(amount), 0) AS value FROM deals WHERE stage = 'won' AND ($1::date IS NULL OR close_date >= $1::date) AND ($2::date IS NULL OR close_date <= $2::date)",
    [
      { $filter: "period", at: from },
      { $filter: "period", at: to },
    ],
  );

const closedIn = (from: PeriodPart, to: PeriodPart) =>
  ({
    input: {
      filter: {
        conditions: [
          {
            field: "close_date",
            operator: "isBetween",
            value: [
              { $filter: "period", at: from },
              { $filter: "period", at: to },
            ],
          },
        ],
      },
      measures: [{ field: "amount", fn: "sum" }],
      object: "deals",
    },
    procedure: "records.aggregate",
  }) satisfies DataBinding;

const home = (root: UiSpec["root"], data?: UiSpec["data"]) =>
  ({ place: "home", spec: data ? { root, data } : { root } }) satisfies UiSpecExample;

const amountByStage = {
  input: {
    groupBy: [{ field: "stage" }],
    measures: [{ field: "amount", fn: "sum" }],
    object: "deals",
  },
  procedure: "records.aggregate",
} satisfies DataBinding;

const boundExample = (
  root: Extract<UiSpec["root"], { data: string }>,
  source: string | DataBinding,
) => home(root, { [root.data]: isText(source) ? sql(source) : source });

/** One for every node, or this doesn't compile: a node joins the catalog with its example. */
export const UI_SPEC_EXAMPLES = {
  aggregateStat: boundExample(
    { data: "wonValue", label: "Won this far", type: "aggregateStat" },
    wonValue,
  ),
  ask: home({
    placeholder: "Ask about the pipeline",
    prompts: ["Which deals are stuck?", "Who should I call this week?"],
    type: "ask",
  }),
  badge: home({ text: "Beta", type: "badge", variant: "secondary" }),
  bars: boundExample(
    {
      category: "stage",
      data: "valueByStage",
      format: "currencyCompact",
      series: [{ column: "sum_amount", label: "Value" }],
      type: "bars",
    },
    amountByStage,
  ),
  button: {
    object: "deals",
    place: "record.side",
    spec: {
      root: {
        action: {
          call: "records.update",
          input: {
            object: { $context: "object" },
            records: [{ recordId: { $context: "recordId" }, values: { stage: "won" } }],
          },
        },
        label: "Mark as won",
        type: "button",
        variant: "outline",
      },
    },
  },
  callout: home({
    text: "Deals with no close date don't count toward the forecast.",
    title: "Forecast",
    tone: "warning",
    type: "callout",
  }),
  card: home(
    {
      children: [{ columns: ["stage", "amount"], data: "deals", type: "recordTable" }],
      description: "The five newest",
      title: "Deals",
      type: "card",
    },
    { deals },
  ),
  chart: boundExample({ data: "byStage", kind: "bar", type: "chart" }, amountByStage),
  cohorts: boundExample(
    {
      cohort: "cohort",
      data: "wonByCohort",
      period: "months",
      type: "cohorts",
      value: "won",
    },
    "SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS cohort, (date_part('year', age(close_date, created_at)) * 12 + date_part('month', age(close_date, created_at)))::int AS months, count(*) AS won FROM deals WHERE stage = 'won' GROUP BY 1, 2 ORDER BY 1, 2",
  ),
  distribution: boundExample(
    {
      bins: 8,
      data: "dealSizes",
      format: "currencyCompact",
      type: "distribution",
      value: "amount",
    },
    "SELECT amount, stage FROM deals WHERE amount IS NOT NULL",
  ),
  donut: boundExample(
    {
      category: "industry",
      data: "companiesByIndustry",
      total: "Companies",
      type: "donut",
      value: "count",
    },
    {
      input: { groupBy: [{ field: "industry" }], object: "companies" },
      procedure: "records.aggregate",
    },
  ),
  dumbbell: boundExample(
    {
      category: "owner",
      data: "sizeByOwner",
      format: "currencyCompact",
      from: { column: "open", label: "Open deals" },
      to: { column: "won", label: "Won deals" },
      type: "dumbbell",
    },
    "SELECT owner, avg(amount) FILTER (WHERE stage NOT IN ('won', 'lost')) AS open, avg(amount) FILTER (WHERE stage = 'won') AS won FROM deals GROUP BY owner ORDER BY owner",
  ),
  flow: boundExample(
    {
      data: "industryToStage",
      format: "currencyCompact",
      source: "industry",
      target: "stage",
      type: "flow",
      value: "value",
    },
    "SELECT initcap(replace(c.industry, '_', ' ')) AS industry, initcap(d.stage) AS stage, sum(d.amount) AS value FROM deals d JOIN companies c ON c.id = d.company GROUP BY 1, 2",
  ),
  funnel: boundExample(
    { data: "reached", stage: "stage", type: "funnel", value: "reached" },
    "SELECT stage, reached FROM (VALUES ('Lead', 1, ARRAY['lead', 'qualified', 'proposal', 'won']), ('Qualified', 2, ARRAY['qualified', 'proposal', 'won']), ('Proposal', 3, ARRAY['proposal', 'won']), ('Won', 4, ARRAY['won'])) AS steps (stage, step, stages) CROSS JOIN LATERAL (SELECT count(*) AS reached FROM deals WHERE deals.stage = ANY (steps.stages)) AS counted ORDER BY step",
  ),
  geoMap: boundExample(
    {
      data: "revenueByCountry",
      format: "currencyCompact",
      region: "country",
      type: "geoMap",
      value: "revenue",
    },
    "SELECT country, sum(annual_revenue) AS revenue FROM companies GROUP BY country ORDER BY revenue DESC",
  ),
  grid: home(
    {
      children: [
        { label: "Deals", type: "stat", value: { $data: "deals", path: "total.count" } },
        { label: "Quota", type: "progress", value: 64 },
      ],
      columns: 2,
      type: "grid",
    },
    { deals },
  ),
  heading: home({ level: 2, text: "This quarter", type: "heading" }),
  heatmap: boundExample(
    {
      data: "dealsByIndustryAndStage",
      type: "heatmap",
      value: "deals",
      x: "stage",
      y: "industry",
    },
    "SELECT initcap(replace(c.industry, '_', ' ')) AS industry, initcap(d.stage) AS stage, count(*) AS deals FROM deals d JOIN companies c ON c.id = d.company GROUP BY 1, 2",
  ),
  intervals: boundExample(
    {
      category: "industry",
      data: "sizeRange",
      format: "currencyCompact",
      high: "largest",
      low: "smallest",
      type: "intervals",
      value: "median",
    },
    "SELECT initcap(replace(c.industry, '_', ' ')) AS industry, min(d.amount) AS smallest, max(d.amount) AS largest, percentile_cont(0.5) WITHIN GROUP (ORDER BY d.amount) AS median FROM deals d JOIN companies c ON c.id = d.company GROUP BY 1 ORDER BY 1",
  ),
  keyValues: home(
    {
      items: [
        { label: "Deals", value: { $data: "deals", path: "rows.0.deals" } },
        {
          format: "currency",
          label: "Average deal",
          value: { $data: "deals", path: "rows.0.average" },
        },
        { label: "Sales cycle target", value: "45 days" },
      ],
      type: "keyValues",
    },
    { deals: sql("SELECT count(*) AS deals, avg(amount) AS average FROM deals") },
  ),
  kpi: home(
    {
      children: [
        { default: "90d", name: "period", type: "periodFilter" },
        {
          format: "currencyCompact",
          label: "Won",
          previous: { $data: "wonBefore", path: "rows.0.value" },
          trend: { data: "dealsByMonth", x: "month", y: "value" },
          type: "kpi",
          value: { $data: "won", path: "rows.0.value" },
        },
      ],
      type: "stack",
    },
    {
      dealsByMonth,
      won: wonIn("start", "end"),
      wonBefore: wonIn("previousStart", "previousEnd"),
    },
  ),
  kpis: home(
    {
      items: [
        { label: "Open deals", value: { $data: "totals", path: "rows.0.open" } },
        {
          format: "currencyCompact",
          label: "Pipeline",
          value: { $data: "totals", path: "rows.0.pipeline" },
        },
        {
          format: "percent",
          label: "Win rate",
          value: { $data: "totals", path: "rows.0.win_rate" },
        },
      ],
      type: "kpis",
    },
    {
      totals: sql(
        "SELECT count(*) FILTER (WHERE stage NOT IN ('won', 'lost')) AS open, sum(amount) FILTER (WHERE stage NOT IN ('won', 'lost')) AS pipeline, round(count(*) FILTER (WHERE stage = 'won')::numeric / nullif(count(*) FILTER (WHERE stage IN ('won', 'lost')), 0), 3) AS win_rate FROM deals",
      ),
    },
  ),
  leaderboard: boundExample(
    {
      data: "wonByOwner",
      detail: "deals",
      format: "currency",
      label: "owner",
      type: "leaderboard",
      value: "won",
    },
    "SELECT owner, sum(amount) AS won, count(*) || ' deals' AS deals FROM deals WHERE stage = 'won' GROUP BY owner ORDER BY won DESC",
  ),
  link: home({ label: "All deals", to: { object: "deals" }, type: "link" }),
  periodFilter: home(
    {
      children: [
        {
          default: "30d",
          label: "Closing",
          name: "period",
          presets: ["7d", "30d", "90d", "qtd"],
          type: "periodFilter",
        },
        {
          data: "closed",
          label: "Value closing",
          previous: "closedBefore",
          type: "aggregateStat",
        },
      ],
      type: "stack",
    },
    {
      closed: closedIn("start", "end"),
      closedBefore: closedIn("previousStart", "previousEnd"),
    },
  ),
  pointMap: boundExample(
    {
      data: "offices",
      format: "currencyCompact",
      label: "name",
      latitude: "latitude",
      longitude: "longitude",
      size: "annual_revenue",
      type: "pointMap",
    },
    "SELECT name, city, latitude, longitude, annual_revenue FROM companies",
  ),
  progress: home(
    {
      label: "Deals toward 50",
      max: 50,
      type: "progress",
      value: { $data: "deals", path: "total.count" },
    },
    { deals },
  ),
  recordFields: {
    object: "deals",
    place: "record.side",
    spec: {
      data: { deal: thisRecord },
      root: { data: "deal", fields: ["stage", "amount", "close_date"], type: "recordFields" },
    },
  },
  recordList: {
    object: "companies",
    place: "record.side",
    spec: {
      data: { deals: dealsOfThisCompany },
      root: { data: "deals", empty: "No deals with this company", type: "recordList" },
    },
  },
  recordTable: boundExample(
    { columns: ["stage", "amount", "close_date"], data: "deals", type: "recordTable" },
    deals,
  ),
  scatter: boundExample(
    {
      by: "industry",
      data: "companySizes",
      label: "name",
      trend: true,
      type: "scatter",
      x: { column: "employees", label: "Employees" },
      y: { column: "annual_revenue", label: "Revenue" },
      yFormat: "currencyCompact",
    },
    "SELECT name, initcap(replace(industry, '_', ' ')) AS industry, employees, annual_revenue FROM companies",
  ),
  section: home(
    {
      children: [
        {
          data: "dealsByMonth",
          kind: "bar",
          series: [{ column: "deals", label: "Deals" }],
          type: "timeSeries",
          x: "month",
        },
      ],
      description: "Deals created each month, from the first one on.",
      title: "New business",
      type: "section",
    },
    { dealsByMonth },
  ),
  segmentedBar: boundExample(
    {
      category: "stage",
      colors: { lost: "red", won: "green" },
      data: "dealsByStage",
      type: "segmentedBar",
      value: "count",
    },
    {
      input: { groupBy: [{ field: "stage" }], object: "deals" },
      procedure: "records.aggregate",
    },
  ),
  selectFilter: home(
    {
      children: [
        {
          default: ["proposal"],
          label: "Stage",
          multiple: true,
          name: "stages",
          options: [
            { label: "Lead", value: "lead" },
            { label: "Qualified", value: "qualified" },
            { label: "Proposal", value: "proposal" },
            { label: "Won", value: "won" },
          ],
          style: "chips",
          type: "selectFilter",
        },
        { columns: ["stage", "amount"], data: "dealsInStages", type: "recordTable" },
      ],
      type: "stack",
    },
    {
      dealsInStages: {
        input: {
          filter: {
            conditions: [{ field: "stage", operator: "inArray", value: { $filter: "stages" } }],
          },
          limit: 5,
          object: "deals",
        },
        procedure: "records.list",
      },
    },
  ),
  separator: home({
    children: [
      { text: "Above the line", type: "text" },
      { type: "separator" },
      { text: "Below it", tone: "muted", type: "text" },
    ],
    gap: "sm",
    type: "stack",
  }),
  smallMultiples: boundExample(
    { by: "owner", data: "createdByOwner", type: "smallMultiples", x: "month", y: "deals" },
    "SELECT owner, to_char(date_trunc('month', created_at), 'YYYY-MM') AS month, count(*) AS deals FROM deals GROUP BY 1, 2 ORDER BY 1, 2",
  ),
  stack: home({
    children: [
      { color: "green", text: "Won", type: "tag" },
      { color: "amber", text: "Proposal", type: "tag" },
      { text: "Lost", type: "tag" },
    ],
    direction: "horizontal",
    gap: "sm",
    type: "stack",
  }),
  stat: home({
    currency: "USD",
    format: "currency",
    label: "Target",
    type: "stat",
    value: 250_000,
  }),
  table: boundExample(
    {
      columns: [
        { column: "owner", label: "Owner" },
        { column: "deals", label: "Deals" },
        { column: "value", format: "currency", label: "Pipeline", show: "bar" },
        { column: "won", format: "currency", label: "Won" },
      ],
      data: "byOwner",
      type: "table",
    },
    "SELECT owner, count(*) AS deals, sum(amount) AS value, sum(amount) FILTER (WHERE stage = 'won') AS won FROM deals GROUP BY owner ORDER BY value DESC",
  ),
  tabs: home(
    {
      tabs: [
        { content: { data: "openDeals", type: "recordList" }, label: "Newest" },
        { content: { data: "won", empty: "Nothing won yet", type: "recordList" }, label: "Won" },
      ],
      type: "tabs",
    },
    {
      openDeals: deals,
      won: {
        input: {
          filter: { conditions: [{ field: "stage", operator: "eq", value: "won" }] },
          limit: 5,
          object: "deals",
        },
        procedure: "records.list",
      },
    },
  ),
  tag: home({ color: "blue", text: "Key account", type: "tag" }),
  text: home({ text: "Deals close at the end of each month.", tone: "muted", type: "text" }),
  timeSeries: boundExample(
    {
      data: "dealsByMonth",
      format: "currencyCompact",
      kind: "area",
      references: [{ label: "Monthly target", value: 100_000 }],
      series: [{ column: "value", label: "Created value" }],
      type: "timeSeries",
      x: "month",
    },
    dealsByMonth,
  ),
  timeline: boundExample(
    {
      data: "openDeals",
      end: "close_date",
      lane: "name",
      start: "created_at",
      status: "stage",
      type: "timeline",
    },
    "SELECT name, created_at, close_date, initcap(stage) AS stage FROM deals WHERE stage NOT IN ('won', 'lost') ORDER BY close_date LIMIT 8",
  ),
  treemap: boundExample(
    {
      category: "name",
      data: "revenue",
      format: "currencyCompact",
      group: "industry",
      type: "treemap",
      value: "annual_revenue",
    },
    "SELECT name, initcap(replace(industry, '_', ' ')) AS industry, annual_revenue FROM companies",
  ),
  waterfall: boundExample(
    {
      category: "step",
      data: "bridge",
      format: "currencyCompact",
      total: "Still open",
      type: "waterfall",
      value: "change",
    },
    "SELECT step, change FROM (VALUES (1, 'Created', (SELECT sum(amount) FROM deals)), (2, 'Lost', -(SELECT coalesce(sum(amount), 0) FROM deals WHERE stage = 'lost')), (3, 'Won', -(SELECT coalesce(sum(amount), 0) FROM deals WHERE stage = 'won'))) AS steps (position, step, change) ORDER BY position",
  ),
} satisfies Record<UiNodeType, UiSpecExample>;

/** What the node's schema says it draws. */
export const uiNodeDescriptionOf = (type: UiNodeType) =>
  uiNodeSchema.options.find((option) => option.shape.type.value === type)?.description ?? "";

export const UI_NODE_TYPES = uiNodeSchema.options.map((option) => option.shape.type.value);

export const uiSpecExampleSchema = z.object({
  object: z.string().optional().describe("On a record page, the object whose records it shows on"),
  place: placeIdSchema,
  spec: jsonObjectSchema.describe("A spec as plugins_manifest_schema's schema takes it"),
  type: z.string().describe("The node it shows"),
});

/** Every example, in the catalog's order, as agents read them. */
export const uiSpecExamplesOf = () =>
  UI_NODE_TYPES.map((type) => {
    const example: UiSpecExample = UI_SPEC_EXAMPLES[type];

    return { ...example, spec: jsonObjectSchema.parse(example.spec), type };
  });

/** How a dashboard reads well, beyond what each node's schema says: agents get these with the examples. */
export const DASHBOARD_RULES = [
  "A dashboard reads top down: filters first (a periodFilter, selectFilters), then a kpis strip of the few numbers that matter, then sections of charts in grid rows, then detail tables.",
  "Each headline number and chart near the top says something the others there don't: never a count beside its own share, or the same numbers in a second chart. Detail further down may break them down again.",
  "Give a number its change only from real data: a previous binding that reads the period before (previousStart, previousEnd). Leave previous out rather than repeat the current value or guess.",
  "When the last period is still in progress (this month), say so in its card's description and set the time series' forecastFrom to it, so it draws dashed instead of looking like a fall.",
  "Titles name what is shown in a few plain words, never a question or a generic heading (Overview, Key insights). Category labels read as people write them: Health & beauty, not health_beauty; dates stay ISO (2026-10-08, 2026-10) and charts print them.",
  "Pick the chart for the question: change over time a timeSeries, a ranking bars or a leaderboard, parts of a whole a donut (six slices at most) or segmentedBar, steps a funnel, two numbers together a scatter. Every chart sits in a card with a title.",
  'Write SQL so each column is one thing with a plain name, already aggregated to what the node draws; pass filter values as params ($1::date) through { "$filter" }, never into the SQL text. All time passes null: ($1::date IS NULL OR day >= $1::date) AND ($2::date IS NULL OR day < $2::date + 1).',
] as const;
