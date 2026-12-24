import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { filterGroupSchema } from "@repo/contract/filter/filter-schema";
import type { View, ViewConfig } from "@repo/contract/view/view-schema";
import { makeField } from "@repo/plugin-sdk/testing";

import type { ViewTypeOf } from "./view-config.ts";
import {
  changesOptions,
  commonConfigChanges,
  newViewConfigOf,
  sanitizeDraft,
  withSavedConfig,
} from "./view-config.ts";

const KEEP = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

const config: ViewConfig = {
  columns: [
    { field: KEEP, hidden: false },
    { field: OTHER, hidden: false, width: 200 },
  ],
  filter: {
    conditions: [
      { field: OTHER, operator: "iLike", value: "x" },
      { field: KEEP, operator: "isNotEmpty", value: "" },
    ],
    join: "and",
  },
  options: {},
  rowHeight: "short",
  sorts: [
    { field: OTHER, direction: "desc" },
    { field: KEEP, direction: "asc" },
  ],
};

describe("newViewConfigOf", () => {
  test("starts a view from the draft's complete rows, a fresh select row left out", () => {
    const draft: ViewConfig = {
      ...config,
      filter: {
        conditions: [
          { field: KEEP, operator: "inArray", value: [] },
          ...config.filter.conditions,
          { field: OTHER, operator: "iLike", value: "" },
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

describe("commonConfigChanges", () => {
  test("ignores what is never saved: unfinished filter rows, key order", () => {
    const draft: ViewConfig = {
      ...config,
      filter: {
        conditions: [...config.filter.conditions, { field: KEEP, operator: "iLike", value: "" }],
        join: config.filter.join,
      },
    };

    assert.deepEqual(commonConfigChanges(config, draft), {});

    const reordered: ViewConfig = {
      sorts: config.sorts,
      rowHeight: config.rowHeight,
      options: config.options,
      filter: { join: config.filter.join, conditions: config.filter.conditions },
      columns: config.columns,
    };

    assert.deepEqual(commonConfigChanges(config, reordered), {});
  });

  test("a part that doesn't parse counts as changed, for the server to judge", () => {
    const repeated: ViewConfig = { ...config, columns: [...config.columns, ...config.columns] };
    assert.deepEqual(commonConfigChanges(repeated, repeated), { columns: repeated.columns });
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
    const left = [makeField({ id: KEEP, slug: "keep" })];
    assert.deepEqual(sanitizeDraft(config, left, noViewTypes), {
      columns: [{ field: KEEP, hidden: false }],
      filter: {
        conditions: [{ field: KEEP, operator: "isNotEmpty", value: "" }],
        join: "and",
      },
      options: {},
      rowHeight: "short",
      sorts: [{ field: KEEP, direction: "asc" }],
    });
  });

  test("drops a removed option's value and a filter the field's new type doesn't take", () => {
    const draft: ViewConfig = {
      ...config,
      filter: {
        conditions: [
          { field: KEEP, operator: "inArray", value: ["won", "lost"] },
          { field: OTHER, operator: "iLike", value: "acme" },
        ],
        join: "and",
      },
    };

    const fields = [
      makeField({
        config: { options: [{ color: "green", label: "Won", value: "won" }] },
        filterVariant: "select",
        id: KEEP,
        slug: "keep",
        type: "select",
      }),
      makeField({ filterVariant: "number", id: OTHER, slug: "other", type: "number" }),
    ];

    assert.deepEqual(sanitizeDraft(draft, fields, noViewTypes).filter.conditions, [
      { field: KEEP, operator: "inArray", value: ["won"] },
    ]);
  });
});

describe("withSavedConfig", () => {
  test("keeps a type another tab gave the view while the save was answered", () => {
    const view: View = {
      config,
      id: KEEP,
      mine: ["type"],
      name: "Pipeline",
      objectId: OTHER,
      position: 0,
      type: "kanban/board",
      typeState: "available",
    };

    const saved = {
      ...view,
      config: { ...config, rowHeight: "tall" } satisfies ViewConfig,
      type: "core/table",
    };

    const other = { ...view, id: OTHER };
    assert.deepEqual(withSavedConfig({ views: [view, other] }, saved), {
      views: [{ ...view, config: saved.config }, other],
    });
    assert.equal(withSavedConfig({ views: [other] }, saved), undefined);
  });
});
