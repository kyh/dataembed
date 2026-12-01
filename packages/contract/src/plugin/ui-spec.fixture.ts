import type { UiSpec } from "./ui-spec.ts";

/** Every node of the catalog, valid against the contract. */
export const UI_SPEC_FIXTURE = {
  data: {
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
          { label: "Open deals", type: "stat", value: { $data: "openDeals", path: "total.count" } },
          { currency: "EUR", format: "currency", label: "Target", type: "stat", value: 250_000 },
          { data: "allDealsValue", label: "All deals' value", type: "aggregateStat" },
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
      { data: "dealsByStage", empty: "No deals yet", kind: "pie", type: "chart" },
      { placeholder: "Ask about this company", prompts: ["What's stalling?"], type: "ask" },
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
    ],
    type: "stack",
  },
} satisfies UiSpec;
