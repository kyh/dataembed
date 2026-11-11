import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { filterGroupSchema } from "@repo/contract/crm/filter-schema";
import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { makeAttribute } from "@repo/plugin-sdk/testing";

import type { ViewTypeOf } from "./view-config";
import { changesOptions, newViewConfigOf, sanitizeDraft, sharedConfigChanges } from "./view-config";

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
  options: {},
  rowHeight: "short",
  sorts: [
    { attributeId: OTHER, direction: "desc" },
    { attributeId: KEEP, direction: "asc" },
  ],
};

describe("newViewConfigOf", () => {
  test("starts a view from the draft's complete rows, a fresh select row left out", () => {
    const draft: ViewConfig = {
      ...config,
      filter: {
        conditions: [
          { attributeId: KEEP, operator: "inArray", value: [] },
          ...config.filter.conditions,
          { attributeId: OTHER, operator: "iLike", value: "" },
        ],
        join: "or",
      },
      options: { "kanban/board": { groupBy: KEEP } },
    };
    const started = newViewConfigOf(draft);
    assert.deepEqual(started.filter, { conditions: config.filter.conditions, join: "or" });
    assert.ok(filterGroupSchema.safeParse(started.filter).success);
    assert.deepEqual(Object.keys(started).toSorted(), ["columns", "filter", "rowHeight", "sorts"]);
  });
});

describe("sharedConfigChanges", () => {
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
    assert.deepEqual(sharedConfigChanges(config, draft), {});
    // Postgres jsonb hands the saved config back with its keys in its own order.
    // oxlint-disable-next-line sort-keys -- the point of the test: the same config, keys reordered
    const reordered: ViewConfig = {
      sorts: config.sorts,
      rowHeight: config.rowHeight,
      options: config.options,
      // oxlint-disable-next-line sort-keys -- reordered on purpose, as above
      filter: { join: config.filter.join, conditions: config.filter.conditions },
      columns: config.columns,
    };
    assert.deepEqual(sharedConfigChanges(config, reordered), {});
  });

  test("a part that doesn't parse counts as changed, for the server to judge", () => {
    const repeated: ViewConfig = { ...config, columns: [...config.columns, ...config.columns] };
    assert.deepEqual(sharedConfigChanges(repeated, repeated), { columns: repeated.columns });
  });
});

describe("changesOptions", () => {
  const stored: ViewConfig = {
    ...config,
    options: { "kanban/board": { groupBy: KEEP, hideEmptyGroups: false } },
  };

  test("compares one type's options, key order aside", () => {
    const reordered: ViewConfig = {
      ...config,
      // oxlint-disable-next-line sort-keys -- reordered on purpose: jsonb hands keys back its way
      options: { "kanban/board": { hideEmptyGroups: false, groupBy: KEEP } },
    };
    assert.equal(changesOptions(stored, reordered, "kanban/board"), false);
    const hidden: ViewConfig = {
      ...config,
      options: { "kanban/board": { groupBy: KEEP, hideEmptyGroups: true } },
    };
    assert.equal(changesOptions(stored, hidden, "kanban/board"), true);
  });

  test("ignores another type's options", () => {
    const other: ViewConfig = {
      ...stored,
      options: { ...stored.options, "acme/gantt": { zoom: "week" } },
    };
    assert.equal(changesOptions(stored, other, "kanban/board"), false);
  });
});

const noViewTypes: ViewTypeOf = () => {};

describe("sanitizeDraft", () => {
  test("drops what names a field deleted elsewhere, so the grid's query stays valid", () => {
    // OTHER was deleted from its settings (or by the copilot): only KEEP is left.
    const left = [makeAttribute({ id: KEEP, slug: "keep" })];
    assert.deepEqual(sanitizeDraft(config, left, noViewTypes), {
      columns: [{ attributeId: KEEP, hidden: false }],
      filter: {
        conditions: [{ attributeId: KEEP, operator: "isNotEmpty", value: "" }],
        join: "and",
      },
      options: {},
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
      makeAttribute({
        config: { options: [{ color: "green", label: "Won", value: "won" }] },
        filterVariant: "select",
        id: KEEP,
        slug: "keep",
        type: "select",
      }),
      // A text column whose type changed upstream to a number.
      makeAttribute({ filterVariant: "number", id: OTHER, slug: "other", type: "number" }),
    ];
    assert.deepEqual(sanitizeDraft(draft, attributes, noViewTypes).filter.conditions, [
      { attributeId: KEEP, operator: "inArray", value: ["won"] },
    ]);
  });
});
