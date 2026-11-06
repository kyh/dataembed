import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute, FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { ViewConfig } from "@repo/contract/crm/view-schema";

import { changesSavedView, sanitizeDraft, savableConfig } from "./view-config";

const KEEP = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

const config: ViewConfig = {
  columns: [
    { attributeId: KEEP, hidden: false },
    { attributeId: OTHER, hidden: false, width: 200 },
  ],
  filter: {
    conditions: [
      { attributeId: OTHER, operator: "iLike", value: "x" },
      { attributeId: KEEP, operator: "isNotEmpty", value: "" },
    ],
    join: "and",
  },
  rowHeight: "short",
  sorts: [
    { attributeId: OTHER, direction: "desc" },
    { attributeId: KEEP, direction: "asc" },
  ],
};

describe("savableConfig", () => {
  test("keeps only complete filter conditions", () => {
    const draft: ViewConfig = {
      ...config,
      filter: {
        conditions: [
          { attributeId: KEEP, operator: "iLike", value: "" },
          { attributeId: KEEP, operator: "iLike", value: "acme" },
        ],
        join: "and",
      },
    };
    assert.deepEqual(savableConfig(draft).filter.conditions, [
      { attributeId: KEEP, operator: "iLike", value: "acme" },
    ]);
  });
});

describe("changesSavedView", () => {
  test("ignores what is never saved: unfinished filter rows, key order", () => {
    const draft: ViewConfig = {
      ...config,
      filter: {
        conditions: [
          ...config.filter.conditions,
          { attributeId: KEEP, operator: "iLike", value: "" },
        ],
        join: config.filter.join,
      },
    };
    assert.equal(changesSavedView(config, draft), false);
    // Postgres jsonb hands the saved config back with its keys in its own order.
    // oxlint-disable-next-line sort-keys -- the point of the test: the same config, keys reordered
    const reordered: ViewConfig = {
      sorts: config.sorts,
      rowHeight: config.rowHeight,
      // oxlint-disable-next-line sort-keys -- reordered on purpose, as above
      filter: { join: config.filter.join, conditions: config.filter.conditions },
      columns: config.columns,
    };
    assert.equal(changesSavedView(config, reordered), false);
  });

  test("sees a real change", () => {
    assert.equal(changesSavedView(config, { ...config, sorts: [] }), true);
    assert.equal(changesSavedView(config, { ...config, rowHeight: "tall" }), true);
  });
});

/** The filter variants of the core types these attributes use; anything else filters as text. */
const VARIANTS = new Map<string, FilterVariant>([
  ["number", "number"],
  ["select", "select"],
  ["text", "text"],
]);

const attribute = (id: string, type: string, extra: Partial<Attribute> = {}): Attribute => ({
  columnName: id,
  config: {},
  description: null,
  drift: "ok",
  filterVariant: VARIANTS.get(type) ?? "text",
  id,
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: id,
  objectId: "object",
  position: 0,
  slug: id,
  sortable: true,
  sourceType: "text",
  storage: "column",
  type,
  writable: { create: true, update: true },
  ...extra,
});

describe("sanitizeDraft", () => {
  test("drops what names a field deleted elsewhere, so the grid's query stays valid", () => {
    // OTHER was deleted from its settings (or by the copilot): only KEEP is left.
    assert.deepEqual(sanitizeDraft(config, [attribute(KEEP, "text")]), {
      columns: [{ attributeId: KEEP, hidden: false }],
      filter: {
        conditions: [{ attributeId: KEEP, operator: "isNotEmpty", value: "" }],
        join: "and",
      },
      rowHeight: "short",
      sorts: [{ attributeId: KEEP, direction: "asc" }],
    });
  });

  test("drops a removed option's value and a filter the field's new type doesn't take", () => {
    const draft: ViewConfig = {
      ...config,
      filter: {
        conditions: [
          { attributeId: KEEP, operator: "inArray", value: ["won", "lost"] },
          { attributeId: OTHER, operator: "iLike", value: "acme" },
        ],
        join: "and",
      },
    };
    const attributes = [
      attribute(KEEP, "select", {
        config: { options: [{ color: "green", label: "Won", value: "won" }] },
      }),
      // A text column whose type changed upstream to a number.
      attribute(OTHER, "number"),
    ];
    assert.deepEqual(sanitizeDraft(draft, attributes).filter.conditions, [
      { attributeId: KEEP, operator: "inArray", value: ["won"] },
    ]);
  });

  test("keeps a condition still being filled in", () => {
    const draft: ViewConfig = {
      ...config,
      filter: { conditions: [{ attributeId: KEEP, operator: "iLike", value: "" }], join: "and" },
    };
    assert.deepEqual(sanitizeDraft(draft, [attribute(KEEP, "text")]).filter, draft.filter);
  });
});
