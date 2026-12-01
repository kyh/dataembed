import { z } from "zod";

import { jsonObjectSchema } from "../value/value-schema.ts";
import type { PlaceId } from "./places.ts";
import { placeIdSchema } from "./places.ts";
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

/** One for every node, or this doesn't compile: a node joins the catalog with its example. */
export const UI_SPEC_EXAMPLES = {
  aggregateStat: {
    place: "home",
    spec: {
      data: { wonValue },
      root: { data: "wonValue", label: "Won this far", type: "aggregateStat" },
    },
  },
  ask: {
    place: "home",
    spec: {
      root: {
        placeholder: "Ask about the pipeline",
        prompts: ["Which deals are stuck?", "Who should I call this week?"],
        type: "ask",
      },
    },
  },
  badge: {
    place: "home",
    spec: { root: { text: "Beta", type: "badge", variant: "secondary" } },
  },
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
  callout: {
    place: "home",
    spec: {
      root: {
        text: "Deals with no close date don't count toward the forecast.",
        title: "Forecast",
        tone: "warning",
        type: "callout",
      },
    },
  },
  card: {
    place: "home",
    spec: {
      data: { deals },
      root: {
        children: [{ columns: ["stage", "amount"], data: "deals", type: "recordTable" }],
        description: "The five newest",
        title: "Deals",
        type: "card",
      },
    },
  },
  chart: {
    place: "home",
    spec: {
      data: {
        byStage: {
          input: {
            groupBy: [{ field: "stage" }],
            measures: [{ field: "amount", fn: "sum" }],
            object: "deals",
          },
          procedure: "records.aggregate",
        },
      },
      root: { data: "byStage", kind: "bar", type: "chart" },
    },
  },
  grid: {
    place: "home",
    spec: {
      data: { deals },
      root: {
        children: [
          { label: "Deals", type: "stat", value: { $data: "deals", path: "total.count" } },
          { label: "Quota", type: "progress", value: 64 },
        ],
        columns: 2,
        type: "grid",
      },
    },
  },
  heading: {
    place: "home",
    spec: { root: { level: 2, text: "This quarter", type: "heading" } },
  },
  link: {
    place: "home",
    spec: { root: { label: "All deals", to: { object: "deals" }, type: "link" } },
  },
  progress: {
    place: "home",
    spec: {
      data: { deals },
      root: {
        label: "Deals toward 50",
        max: 50,
        type: "progress",
        value: { $data: "deals", path: "total.count" },
      },
    },
  },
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
  recordTable: {
    place: "home",
    spec: {
      data: { deals },
      root: { columns: ["stage", "amount", "close_date"], data: "deals", type: "recordTable" },
    },
  },
  separator: {
    place: "home",
    spec: {
      root: {
        children: [
          { text: "Above the line", type: "text" },
          { type: "separator" },
          { text: "Below it", tone: "muted", type: "text" },
        ],
        gap: "sm",
        type: "stack",
      },
    },
  },
  stack: {
    place: "home",
    spec: {
      root: {
        children: [
          { color: "green", text: "Won", type: "tag" },
          { color: "amber", text: "Proposal", type: "tag" },
          { text: "Lost", type: "tag" },
        ],
        direction: "horizontal",
        gap: "sm",
        type: "stack",
      },
    },
  },
  stat: {
    place: "home",
    spec: {
      root: { currency: "USD", format: "currency", label: "Target", type: "stat", value: 250_000 },
    },
  },
  tabs: {
    place: "home",
    spec: {
      data: {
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
      root: {
        tabs: [
          { content: { data: "openDeals", type: "recordList" }, label: "Newest" },
          { content: { data: "won", empty: "Nothing won yet", type: "recordList" }, label: "Won" },
        ],
        type: "tabs",
      },
    },
  },
  tag: {
    place: "home",
    spec: { root: { color: "blue", text: "Key account", type: "tag" } },
  },
  text: {
    place: "home",
    spec: { root: { text: "Deals close at the end of each month.", tone: "muted", type: "text" } },
  },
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
