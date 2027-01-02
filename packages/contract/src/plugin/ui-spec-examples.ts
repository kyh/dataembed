import { z } from "zod";

import type { JsonObject, JsonValue } from "../value/value-schema.ts";
import { isText, jsonObjectSchema } from "../value/value-schema.ts";
import type { PlaceId } from "./places.ts";
import { placeIdSchema } from "./places.ts";
import type { PeriodPart } from "./spec-filters.ts";
import type { DataBinding, UiNodeType, UiSpec } from "./ui-spec.ts";
import { uiNodeSchema } from "./ui-spec.ts";

/**
 * A spec that shows one node of the catalog at work, over the Power projects demo's projects,
 * developers and monthly reports. A record page's example shows on a record of `object`.
 */
export type UiSpecExample =
  | { object: string; place: "record.side" | "record.tabs"; spec: UiSpec }
  | { place: Exclude<PlaceId, "record.side" | "record.tabs">; spec: UiSpec };

const projects = {
  input: { limit: 5, object: "projects" },
  procedure: "records.list",
} satisfies DataBinding;

const projectsAt = (stage: string) =>
  ({
    input: {
      filter: { conditions: [{ field: "stage", operator: "eq", value: stage }] },
      limit: 5,
      object: "projects",
    },
    procedure: "records.list",
  }) satisfies DataBinding;

const projectsOfThisDeveloper = {
  input: {
    filter: {
      conditions: [{ field: "developer", operator: "eq", value: { $context: "recordId" } }],
    },
    limit: 5,
    object: "projects",
  },
  procedure: "records.list",
} satisfies DataBinding;

const thisRecord = {
  input: { object: { $context: "object" }, recordId: { $context: "recordId" } },
  procedure: "records.get",
} satisfies DataBinding;

const DEMO = "Power projects demo";

const sql = (text: string, params?: JsonValue[]) => {
  const input: JsonObject =
    params === undefined
      ? { dataSource: DEMO, sql: text }
      : { dataSource: DEMO, params, sql: text };

  return { input, procedure: "sql.query" } satisfies DataBinding;
};

const changesByMonth = sql(
  "SELECT to_char(reported_on, 'YYYY-MM') AS month, count(*) AS changes FROM project_updates WHERE reported_on >= '2025-01-01' GROUP BY 1 ORDER BY 1",
);

const changesIn = (from: PeriodPart, to: PeriodPart) =>
  sql(
    "SELECT count(*) AS value FROM project_updates WHERE ($1::date IS NULL OR reported_on >= $1::date) AND ($2::date IS NULL OR reported_on <= $2::date)",
    [
      { $filter: "period", at: from },
      { $filter: "period", at: to },
    ],
  );

const reportedIn = (from: PeriodPart, to: PeriodPart) =>
  ({
    input: {
      filter: {
        conditions: [
          {
            field: "reported_on",
            operator: "isBetween",
            value: [
              { $filter: "period", at: from },
              { $filter: "period", at: to },
            ],
          },
        ],
      },
      object: "project_updates",
    },
    procedure: "records.aggregate",
  }) satisfies DataBinding;

const home = (root: UiSpec["root"], data?: UiSpec["data"]) =>
  ({ place: "home", spec: data ? { root, data } : { root } }) satisfies UiSpecExample;

const capacityByStage = {
  input: {
    groupBy: [{ field: "stage" }],
    measures: [{ field: "capacity_mw", fn: "sum" }],
    object: "projects",
  },
  procedure: "records.aggregate",
} satisfies DataBinding;

const boundExample = (
  root: Extract<UiSpec["root"], { data: string }>,
  source: string | DataBinding,
) => home(root, { [root.data]: isText(source) ? sql(source) : source });

/** One for every node, or this doesn't compile: a node joins the catalog with its example. */
export const UI_SPEC_EXAMPLES = {
  ask: home({
    placeholder: "Ask about the projects",
    prompts: ["Which projects slipped the most?", "What comes online next in Texas?"],
    type: "ask",
  }),
  badge: home({ text: "Beta", type: "badge", variant: "secondary" }),
  bars: boundExample(
    {
      category: "stage",
      data: "capacityByStage",
      format: "compact",
      series: [{ column: "measure1", label: "MW" }],
      type: "bars",
    },
    capacityByStage,
  ),
  button: {
    object: "projects",
    place: "record.side",
    spec: {
      root: {
        action: {
          call: "records.update",
          input: {
            object: { $context: "object" },
            records: [{ recordId: { $context: "recordId" }, values: { stage: "operating" } }],
          },
        },
        label: "Mark as operating",
        type: "button",
        variant: "outline",
      },
    },
  },
  callout: home({
    text: "Only units of 300 MW or more are here, so totals aren't the whole US.",
    title: "Coverage",
    tone: "warning",
    type: "callout",
  }),
  card: home(
    {
      children: [{ columns: ["stage", "capacity_mw"], data: "projects", type: "recordTable" }],
      description: "Five of them",
      title: "Projects",
      type: "card",
    },
    { projects },
  ),
  cohorts: boundExample(
    {
      cohort: "cohort",
      data: "startedByCohort",
      period: "years",
      type: "cohorts",
      value: "started",
    },
    "SELECT to_char(p.first_reported_on, 'YYYY') AS cohort, date_part('year', age(u.started_on, p.first_reported_on))::int AS years, count(*) AS started FROM projects p JOIN (SELECT project, min(reported_on) AS started_on FROM project_updates WHERE stage IN ('under_construction', 'over_half_built', 'completed', 'operating') GROUP BY project) u ON u.project = p.id GROUP BY 1, 2 ORDER BY 1, 2",
  ),
  distribution: boundExample(
    {
      bins: 8,
      data: "sizes",
      format: "number",
      type: "distribution",
      value: "capacity_mw",
    },
    "SELECT capacity_mw, technology FROM projects",
  ),
  donut: boundExample(
    {
      category: "technology",
      data: "projectsByTechnology",
      total: "Projects",
      type: "donut",
      value: "count",
    },
    {
      input: { groupBy: [{ field: "technology" }], object: "projects" },
      procedure: "records.aggregate",
    },
  ),
  dumbbell: boundExample(
    {
      category: "technology",
      data: "monthsByTechnology",
      format: "number",
      from: { column: "first", label: "Months in the first plan" },
      to: { column: "now", label: "Months in the plan now" },
      type: "dumbbell",
    },
    "SELECT initcap(replace(technology, '_', ' ')) AS technology, avg(first_online_on - first_reported_on) / 30.4 AS first, avg(online_on - first_reported_on) / 30.4 AS now FROM projects GROUP BY 1 ORDER BY 1",
  ),
  flow: boundExample(
    {
      data: "technologyToStage",
      format: "compact",
      source: "technology",
      target: "stage",
      type: "flow",
      value: "mw",
    },
    "SELECT initcap(replace(technology, '_', ' ')) AS technology, initcap(replace(stage, '_', ' ')) AS stage, sum(capacity_mw) AS mw FROM projects GROUP BY 1, 2",
  ),
  funnel: boundExample(
    { data: "reached", stage: "stage", type: "funnel", value: "reached" },
    "SELECT stage, reached FROM (VALUES ('Planned', 1, ARRAY['planned', 'permits_pending', 'approved', 'under_construction', 'over_half_built', 'completed', 'operating']), ('Approved', 2, ARRAY['approved', 'under_construction', 'over_half_built', 'completed', 'operating']), ('Building', 3, ARRAY['under_construction', 'over_half_built', 'completed', 'operating']), ('Operating', 4, ARRAY['operating'])) AS steps (stage, step, stages) CROSS JOIN LATERAL (SELECT count(*) AS reached FROM projects WHERE projects.stage = ANY (steps.stages)) AS counted ORDER BY step",
  ),
  geoMap: boundExample(
    {
      data: "capacityByState",
      format: "compact",
      region: "state",
      scope: "us",
      type: "geoMap",
      value: "mw",
    },
    "SELECT state, sum(capacity_mw) AS mw FROM projects GROUP BY state ORDER BY mw DESC",
  ),
  grid: home(
    {
      children: [
        { label: "Projects", type: "kpi", value: { $data: "projects", path: "total.count" } },
        {
          label: "Operating",
          max: { $data: "projects", path: "total.count" },
          type: "progress",
          value: { $data: "operating", path: "total.count" },
        },
      ],
      columns: 2,
      type: "grid",
    },
    { operating: projectsAt("operating"), projects },
  ),
  heading: home({ level: 2, text: "This year", type: "heading" }),
  heatmap: boundExample(
    {
      data: "projectsByTechnologyAndStage",
      type: "heatmap",
      value: "projects",
      x: "stage",
      y: "technology",
    },
    "SELECT initcap(replace(technology, '_', ' ')) AS technology, initcap(replace(stage, '_', ' ')) AS stage, count(*) AS projects FROM projects GROUP BY 1, 2",
  ),
  intervals: boundExample(
    {
      category: "technology",
      data: "sizeRange",
      format: "number",
      high: "largest",
      low: "smallest",
      type: "intervals",
      value: "median",
    },
    "SELECT initcap(replace(technology, '_', ' ')) AS technology, min(capacity_mw) AS smallest, max(capacity_mw) AS largest, percentile_cont(0.5) WITHIN GROUP (ORDER BY capacity_mw) AS median FROM projects GROUP BY 1 ORDER BY 1",
  ),
  keyValues: home(
    {
      items: [
        { label: "Projects", value: { $data: "projects", path: "rows.0.projects" } },
        {
          format: "number",
          label: "Average size (MW)",
          value: { $data: "projects", path: "rows.0.average" },
        },
        { label: "Smallest listed", value: "300 MW" },
      ],
      type: "keyValues",
    },
    { projects: sql("SELECT count(*) AS projects, avg(capacity_mw) AS average FROM projects") },
  ),
  kpi: home(
    {
      children: [
        { default: "12m", name: "period", type: "periodFilter" },
        {
          goodWhen: "down",
          label: "Plans changed",
          previous: { $data: "changesBefore", path: "rows.0.value" },
          trend: { data: "changesByMonth", x: "month", y: "changes" },
          type: "kpi",
          value: { $data: "changes", path: "rows.0.value" },
        },
      ],
      type: "stack",
    },
    {
      changes: changesIn("start", "end"),
      changesBefore: changesIn("previousStart", "previousEnd"),
      changesByMonth,
    },
  ),
  kpis: home(
    {
      items: [
        { label: "Being built", value: { $data: "totals", path: "rows.0.building" } },
        {
          format: "compact",
          label: "Capacity (MW)",
          value: { $data: "totals", path: "rows.0.mw" },
        },
        {
          format: "percent",
          label: "Running late",
          value: { $data: "totals", path: "rows.0.late" },
        },
      ],
      type: "kpis",
    },
    {
      totals: sql(
        "SELECT count(*) FILTER (WHERE stage IN ('under_construction', 'over_half_built', 'completed')) AS building, sum(capacity_mw) AS mw, round(count(*) FILTER (WHERE months_late > 0)::numeric / nullif(count(*), 0), 3) AS late FROM projects",
      ),
    },
  ),
  leaderboard: boundExample(
    {
      data: "capacityByDeveloper",
      detail: "projects",
      format: "number",
      label: "developer",
      type: "leaderboard",
      value: "mw",
    },
    "SELECT d.name AS developer, sum(p.capacity_mw) AS mw, count(*) || ' projects' AS projects FROM projects p JOIN developers d ON d.id = p.developer GROUP BY d.id HAVING count(*) > 1 ORDER BY mw DESC LIMIT 8",
  ),
  link: home({ label: "All projects", to: { object: "projects" }, type: "link" }),
  periodFilter: home(
    {
      children: [
        {
          default: "12m",
          label: "Reported",
          name: "period",
          presets: ["90d", "6m", "12m", "all"],
          type: "periodFilter",
        },
        {
          goodWhen: "down",
          label: "Plans changed",
          previous: { $data: "changedBefore", path: "rows.0.measure1" },
          type: "kpi",
          value: { $data: "changed", path: "rows.0.measure1" },
        },
      ],
      type: "stack",
    },
    {
      changed: reportedIn("start", "end"),
      changedBefore: reportedIn("previousStart", "previousEnd"),
    },
  ),
  pointMap: boundExample(
    {
      data: "sites",
      format: "number",
      label: "name",
      latitude: "latitude",
      longitude: "longitude",
      scope: "us",
      size: "capacity_mw",
      type: "pointMap",
    },
    "SELECT name, state, latitude, longitude, capacity_mw FROM projects WHERE stage IN ('under_construction', 'over_half_built')",
  ),
  progress: home(
    {
      label: "Operating toward 50",
      max: 50,
      type: "progress",
      value: { $data: "operating", path: "total.count" },
    },
    { operating: projectsAt("operating") },
  ),
  recordFields: {
    object: "projects",
    place: "record.side",
    spec: {
      data: { project: thisRecord },
      root: {
        data: "project",
        fields: ["stage", "capacity_mw", "online_on"],
        type: "recordFields",
      },
    },
  },
  recordList: {
    object: "developers",
    place: "record.side",
    spec: {
      data: { projects: projectsOfThisDeveloper },
      root: { data: "projects", empty: "No projects by this developer", type: "recordList" },
    },
  },
  recordTable: boundExample(
    { columns: ["stage", "capacity_mw", "online_on"], data: "projects", type: "recordTable" },
    projects,
  ),
  scatter: boundExample(
    {
      by: "technology",
      data: "sizeAndDelay",
      label: "name",
      trend: true,
      type: "scatter",
      x: { column: "capacity_mw", label: "Capacity (MW)" },
      y: { column: "months_late", label: "Months late" },
    },
    "SELECT name, initcap(replace(technology, '_', ' ')) AS technology, capacity_mw, months_late FROM projects WHERE months_late IS NOT NULL",
  ),
  section: home(
    {
      children: [
        {
          data: "changesByMonth",
          kind: "bar",
          series: [{ column: "changes", label: "Changes" }],
          type: "timeSeries",
          x: "month",
        },
      ],
      description: "Stages and dates changed in each monthly report, since January 2025.",
      title: "Changed plans",
      type: "section",
    },
    { changesByMonth },
  ),
  split: home(
    {
      aside: [
        {
          items: [
            {
              format: "compact",
              label: "MW in all",
              value: { $data: "all", path: "rows.0.measure1" },
            },
          ],
          type: "kpis",
        },
        { prompts: ["Which stage grew the most this year?"], type: "ask" },
      ],
      children: [
        {
          children: [
            {
              category: "stage",
              data: "capacityByStage",
              format: "compact",
              series: [{ column: "measure1", label: "MW" }],
              type: "bars",
            },
          ],
          title: "Capacity by stage",
          type: "section",
        },
      ],
      type: "split",
    },
    {
      all: {
        input: { measures: [{ field: "capacity_mw", fn: "sum" }], object: "projects" },
        procedure: "records.aggregate",
      },
      capacityByStage,
    },
  ),
  segmentedBar: boundExample(
    {
      category: "stage",
      colors: { operating: "green", planned: "gray" },
      data: "projectsByStage",
      type: "segmentedBar",
      value: "count",
    },
    {
      input: { groupBy: [{ field: "stage" }], object: "projects" },
      procedure: "records.aggregate",
    },
  ),
  selectFilter: home(
    {
      children: [
        {
          default: ["solar"],
          label: "Technology",
          multiple: true,
          name: "technologies",
          options: [
            { label: "Solar", value: "solar" },
            { label: "Battery", value: "battery" },
            { label: "Gas", value: "gas" },
            { label: "Wind", value: "wind" },
          ],
          style: "chips",
          type: "selectFilter",
        },
        {
          columns: ["technology", "capacity_mw"],
          data: "projectsOfThem",
          type: "recordTable",
        },
      ],
      type: "stack",
    },
    {
      projectsOfThem: {
        input: {
          filter: {
            conditions: [
              { field: "technology", operator: "inArray", value: { $filter: "technologies" } },
            ],
          },
          limit: 5,
          object: "projects",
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
    { by: "technology", data: "capacityByYear", type: "smallMultiples", x: "year", y: "mw" },
    "SELECT initcap(technology) AS technology, to_char(online_on, 'YYYY') AS year, sum(capacity_mw) AS mw FROM projects WHERE technology IN ('solar', 'battery', 'gas', 'wind') GROUP BY 1, 2 ORDER BY 1, 2",
  ),
  stack: home({
    children: [
      { color: "green", text: "Operating", type: "tag" },
      { color: "amber", text: "Permits pending", type: "tag" },
      { text: "Planned", type: "tag" },
    ],
    direction: "horizontal",
    gap: "sm",
    type: "stack",
  }),
  table: boundExample(
    {
      columns: [
        { column: "state", label: "State" },
        { column: "projects", label: "Projects" },
        { column: "mw", format: "number", label: "Capacity (MW)", show: "bar" },
        { column: "late", format: "number", label: "Average months late" },
      ],
      data: "byState",
      type: "table",
    },
    "SELECT state, count(*) AS projects, sum(capacity_mw) AS mw, avg(months_late) AS late FROM projects GROUP BY state ORDER BY mw DESC LIMIT 8",
  ),
  tabs: home(
    {
      tabs: [
        { content: { data: "approved", type: "recordList" }, label: "Approved" },
        {
          content: { data: "operating", empty: "Nothing runs yet", type: "recordList" },
          label: "Operating",
        },
      ],
      type: "tabs",
    },
    { approved: projectsAt("approved"), operating: projectsAt("operating") },
  ),
  tag: home({ color: "blue", text: "Offshore", type: "tag" }),
  text: home({ text: "Developers report their plans every month.", tone: "muted", type: "text" }),
  timeSeries: boundExample(
    {
      data: "capacityByMonth",
      format: "compact",
      kind: "area",
      references: [{ label: "One large reactor", value: 1100 }],
      series: [{ column: "mw", label: "MW coming online" }],
      type: "timeSeries",
      x: "month",
    },
    "SELECT to_char(online_on, 'YYYY-MM') AS month, sum(capacity_mw) AS mw FROM projects WHERE online_on < '2029-01-01' GROUP BY 1 ORDER BY 1",
  ),
  timeline: boundExample(
    {
      data: "building",
      end: "online_on",
      lane: "name",
      start: "first_reported_on",
      status: "stage",
      type: "timeline",
    },
    "SELECT name, first_reported_on, online_on, initcap(replace(stage, '_', ' ')) AS stage FROM projects WHERE stage IN ('under_construction', 'over_half_built') ORDER BY capacity_mw DESC LIMIT 8",
  ),
  treemap: boundExample(
    {
      category: "name",
      data: "capacity",
      format: "number",
      group: "technology",
      type: "treemap",
      value: "capacity_mw",
    },
    "SELECT name, initcap(replace(technology, '_', ' ')) AS technology, capacity_mw FROM projects ORDER BY capacity_mw DESC LIMIT 24",
  ),
  waterfall: boundExample(
    {
      category: "step",
      data: "bridge",
      format: "compact",
      total: "Being built",
      type: "waterfall",
      value: "change",
    },
    "SELECT step, change FROM (VALUES (1, 'All projects', (SELECT sum(capacity_mw) FROM projects)), (2, 'Not started', -(SELECT coalesce(sum(capacity_mw), 0) FROM projects WHERE stage IN ('planned', 'permits_pending', 'approved'))), (3, 'Operating', -(SELECT coalesce(sum(capacity_mw), 0) FROM projects WHERE stage = 'operating'))) AS steps (position, step, change) ORDER BY position",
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
  "A page is one view, not a wall of cards: a split at its root. Its aside holds two to four kpis (the first is the one that matters most), one chips selectFilter and an ask with prompts for what the page leaves out; its children are one section with the single chart that answers the page's question, then one with the records worth opening. Leave the rest to the chat bar.",
  "Only when asked for a dashboard: filters first (a periodFilter, selectFilters), then a kpis strip of the few numbers that matter, then sections of charts in grid rows, then detail tables.",
  "Each headline number and chart near the top says something the others there don't: never a count beside its own share, or the same numbers in a second chart. Detail further down may break them down again.",
  "Give a number its change only from real data: a previous binding that reads the period before (previousStart, previousEnd). Leave previous out rather than repeat the current value or guess.",
  "When the last period is still in progress (this month), say so in its card's description and set the time series' forecastFrom to it, so it draws dashed instead of looking like a fall.",
  "Titles name what is shown in a few plain words, never a question or a generic heading (Overview, Key insights). Category labels read as people write them: Health & beauty, not health_beauty; dates stay ISO (2026-10-08, 2026-10) and charts print them.",
  "Pick the chart for the question: change over time a timeSeries, a ranking bars or a leaderboard, parts of a whole a donut (six slices at most) or segmentedBar, steps a funnel, two numbers together a scatter. Every chart has a title: its section's in a split, its card's elsewhere.",
  'Write SQL so each column is one thing with a plain name, already aggregated to what the node draws; pass filter values as params ($1::date) through { "$filter" }, never into the SQL text. All time passes null: ($1::date IS NULL OR day >= $1::date) AND ($2::date IS NULL OR day < $2::date + 1).',
] as const;
