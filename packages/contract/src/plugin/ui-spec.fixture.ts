import type { UiSpec } from "./ui-spec.ts";

/** Every node of the catalog, valid against the contract. */
export const UI_SPEC_FIXTURE = {
  data: {
    byMonth: {
      input: {
        dataSource: "Sales demo",
        params: [
          { $filter: "period", at: "start" },
          { $filter: "period", at: "end" },
          { $filter: "owner" },
        ],
        sql: "SELECT month, deals, value, owner, stage, lat, lng, country, ends FROM monthly WHERE month BETWEEN $1::date AND $2::date AND ($3::text IS NULL OR owner = $3)",
      },
      procedure: "sql.query",
    },
    byMonthBefore: {
      input: {
        dataSource: "Sales demo",
        params: [
          { $filter: "period", at: "previousStart" },
          { $filter: "period", at: "previousEnd" },
        ],
        sql: "SELECT month, value FROM monthly WHERE month BETWEEN $1::date AND $2::date",
      },
      procedure: "sql.query",
    },
    allDealsValue: {
      input: { measures: [{ field: "amount", fn: "sum" }], object: "deals" },
      procedure: "records.aggregate",
    },
    dealsByStage: {
      input: {
        filter: {
          conditions: [{ field: "company", operator: "eq", value: { $context: "recordId" } }],
        },
        groupBy: [{ field: "stage" }],
        object: "deals",
      },
      procedure: "records.aggregate",
    },
    openDeals: {
      input: {
        filter: {
          conditions: [{ field: "company", operator: "eq", value: { $context: "recordId" } }],
        },
        limit: 5,
        object: "deals",
      },
      procedure: "records.list",
    },
    thisDeal: {
      input: { object: "deals", recordId: { $context: "recordId" } },
      procedure: "records.get",
    },
  },
  root: {
    children: [
      { level: 2, text: "Pipeline", type: "heading" },
      { text: "Open deals with this company.", tone: "muted", type: "text" },
      {
        children: [
          { label: "Open deals", type: "kpi", value: { $data: "openDeals", path: "total.count" } },
          { currency: "EUR", format: "currency", label: "Target", type: "kpi", value: 250_000 },
          {
            format: "currencyCompact",
            label: "All deals' value",
            type: "kpi",
            value: { $data: "allDealsValue", path: "rows.0.measure1" },
          },
        ],
        columns: 3,
        type: "grid",
      },
      { text: { $data: "openDeals", path: "records.0.id" }, type: "badge", variant: "secondary" },
      { data: "openDeals", empty: "No open deals", type: "recordList" },
      { columns: ["name", "amount"], data: "openDeals", type: "recordTable" },
      {
        children: [
          { label: "All deals", to: { object: "deals" }, type: "link" },
          { label: "This deal", to: { object: "deals", recordId: "42" }, type: "link" },
          { label: "Playbook", to: { href: "https://example.com/playbook" }, type: "link" },
          {
            action: {
              call: "records.update",
              input: {
                object: { $context: "object" },
                records: [{ recordId: { $context: "recordId" }, values: { tier: "key" } }],
              },
            },
            label: "Mark as key account",
            type: "button",
            variant: "outline",
          },
        ],
        direction: "horizontal",
        gap: "sm",
        type: "stack",
      },
      {
        category: "stage",
        data: "dealsByStage",
        empty: "No deals yet",
        type: "donut",
        value: "count",
      },
      {
        aside: [
          { placeholder: "Ask about this company", prompts: ["What's stalling?"], type: "ask" },
        ],
        children: [{ text: "Every deal, by stage.", type: "text" }],
        type: "split",
      },
      {
        children: [
          { color: "green", text: "Customer", type: "tag" },
          { type: "separator" },
          { text: "Renewal is due.", title: "Heads up", tone: "warning", type: "callout" },
          { data: "thisDeal", fields: ["amount"], type: "recordFields" },
        ],
        description: { $data: "openDeals", path: "total.count" },
        title: "Account",
        type: "card",
      },
      {
        tabs: [
          {
            content: {
              label: "Open deals toward 10",
              max: 10,
              type: "progress",
              value: { $data: "openDeals", path: "total.count" },
            },
            label: "Progress",
          },
          { content: { text: "Notes go here.", type: "text" }, label: "Notes" },
        ],
        type: "tabs",
      },
      {
        children: [
          { default: "12m", name: "period", type: "periodFilter" },
          {
            label: "Owner",
            name: "owner",
            options: [{ label: "Sam", value: "Sam Rivera" }],
            type: "selectFilter",
          },
          {
            items: [
              {
                format: "currencyCompact",
                label: "Value",
                previous: { $data: "byMonthBefore", path: "rows.0.value" },
                trend: { data: "byMonth", x: "month", y: "value" },
                value: { $data: "byMonth", path: "rows.0.value" },
              },
            ],
            type: "kpis",
          },
          { label: "Deals", type: "kpi", value: { $data: "byMonth", path: "rows.0.deals" } },
          {
            items: [{ label: "Owner", value: { $data: "byMonth", path: "rows.0.owner" } }],
            type: "keyValues",
          },
          {
            columns: [{ column: "owner" }, { column: "value", show: "bar" }],
            data: "byMonth",
            type: "table",
          },
          {
            data: "byMonth",
            previous: { column: "value", data: "byMonthBefore" },
            series: [{ column: "value" }],
            type: "timeSeries",
            x: "month",
          },
          { by: "owner", data: "byMonth", type: "smallMultiples", x: "month", y: "deals" },
          { data: "byMonth", end: "ends", lane: "owner", start: "month", type: "timeline" },
          { category: "owner", data: "byMonth", series: [{ column: "value" }], type: "bars" },
          { data: "byMonth", label: "owner", type: "leaderboard", value: "value" },
          {
            category: "owner",
            data: "byMonth",
            from: { column: "deals" },
            to: { column: "value" },
            type: "dumbbell",
          },
          { data: "byMonth", type: "distribution", value: "value" },
          { category: "owner", data: "byMonth", high: "value", low: "deals", type: "intervals" },
          { category: "stage", data: "byMonth", type: "donut", value: "value" },
          { category: "stage", data: "byMonth", type: "segmentedBar", value: "value" },
          { category: "owner", data: "byMonth", type: "treemap", value: "value" },
          { category: "month", data: "byMonth", type: "waterfall", value: "value" },
          { data: "byMonth", stage: "stage", type: "funnel", value: "deals" },
          { data: "byMonth", source: "owner", target: "stage", type: "flow", value: "value" },
          {
            data: "byMonth",
            type: "scatter",
            x: { column: "deals" },
            y: { column: "value" },
          },
          { data: "byMonth", type: "heatmap", value: "value", x: "month", y: "owner" },
          { cohort: "month", data: "byMonth", period: "deals", type: "cohorts", value: "value" },
          { data: "byMonth", region: "country", type: "geoMap", value: "value" },
          { data: "byMonth", latitude: "lat", longitude: "lng", type: "pointMap" },
        ],
        description: "Every chart of the catalog over one query.",
        title: "Dashboard",
        type: "section",
      },
    ],
    type: "stack",
  },
} satisfies UiSpec;
