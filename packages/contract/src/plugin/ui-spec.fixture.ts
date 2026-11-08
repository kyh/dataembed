import type { UiSpec } from "./ui-spec";

/**
 * A record page's panel with every node of the catalog, valid against the contract: a company's
 * open deals. Tests only.
 */
export const UI_SPEC_FIXTURE = {
  data: {
    allDealsValue: {
      input: { measures: [{ attributeId: "amount", fn: "sum" }], object: "deals" },
      procedure: "records.aggregate",
    },
    dealsByStage: {
      input: {
        filter: {
          conditions: [{ attributeId: "company", operator: "eq", value: { $context: "recordId" } }],
        },
        groupBy: [{ attributeId: "stage" }],
        object: "deals",
      },
      procedure: "records.aggregate",
    },
    openDeals: {
      input: {
        filter: {
          conditions: [{ attributeId: "company", operator: "eq", value: { $context: "recordId" } }],
        },
        limit: 5,
        object: "deals",
      },
      procedure: "records.list",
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
      { text: { $data: "openDeals", path: "rows.0.id" }, type: "badge", variant: "secondary" },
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
                recordId: { $context: "recordId" },
                values: { tier: "key" },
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
    ],
    type: "stack",
  },
} satisfies UiSpec;
