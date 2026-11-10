import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { attributeRef, attributeRefFields } from "@repo/contract/crm/attribute-ref";
import type { Attribute, FilterVariant } from "@repo/contract/crm/attribute-schema";
import { filterGroupSchema } from "@repo/contract/crm/filter-schema";
import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { z } from "zod";

import type { ViewTypeOf } from "./view-config";
import {
  changesOptions,
  newViewConfigOf,
  optionChanges,
  sanitizeDraft,
  savableConfig,
  sharedConfigChanges,
} from "./view-config";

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

/** A board's options, as the kanban plugin declares them; every other type is unknown here. */
const board = { attributeRefs: attributeRefFields(z.object({ groupBy: attributeRef() })) };
const viewTypeOf: ViewTypeOf = (type) => (type === "kanban/board" ? board : undefined);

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

  test("keeps a range open at one end: it filters from that end", () => {
    const from: ViewConfig["filter"] = {
      conditions: [{ attributeId: KEEP, operator: "isBetween", value: ["10", ""] }],
      join: "and",
    };
    assert.deepEqual(savableConfig({ ...config, filter: from }).filter, from);
  });
});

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

  test("names each part that really changed, and only those", () => {
    assert.deepEqual(sharedConfigChanges(config, { ...config, sorts: [] }), { sorts: [] });
    assert.deepEqual(sharedConfigChanges(config, { ...config, rowHeight: "tall" }), {
      rowHeight: "tall",
    });
    assert.deepEqual(sharedConfigChanges(config, { ...config, columns: [], rowHeight: "tall" }), {
      columns: [],
      rowHeight: "tall",
    });
  });

  test("a part that doesn't parse counts as changed, for the server to judge", () => {
    const repeated: ViewConfig = { ...config, columns: [...config.columns, ...config.columns] };
    assert.deepEqual(sharedConfigChanges(repeated, repeated), { columns: repeated.columns });
  });

  test("a change of options is no change of the shared parts", () => {
    const withBoard = { ...config, options: { "kanban/board": { groupBy: KEEP } } };
    assert.deepEqual(sharedConfigChanges(config, withBoard), {});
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

describe("optionChanges", () => {
  const stored: ViewConfig = {
    ...config,
    options: { "kanban/board": { groupBy: KEEP, hideEmptyGroups: false } },
  };

  test("names the options of the type that changed, and only those", () => {
    const hidden: ViewConfig = {
      ...config,
      options: { "kanban/board": { groupBy: KEEP, hideEmptyGroups: true } },
    };
    assert.deepEqual(optionChanges(stored, hidden, "kanban/board"), { hideEmptyGroups: true });
    assert.deepEqual(optionChanges(stored, stored, "kanban/board"), {});
  });

  test("a type with no options yet takes every option named", () => {
    assert.deepEqual(optionChanges(config, stored, "kanban/board"), {
      groupBy: KEEP,
      hideEmptyGroups: false,
    });
  });
});

/** The filter variants of the types these attributes use; plugin types filter as text. */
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
  hasDefault: false,
  id,
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  label: id,
  objectId: "object",
  position: 0,
  slug: id,
  sortable: true,
  sourceType: "text",
  type,
  writable: { create: true, update: true },
  ...extra,
});

describe("sanitizeDraft", () => {
  test("drops what names a field deleted elsewhere, so the grid's query stays valid", () => {
    // OTHER was deleted from its settings (or by the copilot): only KEEP is left.
    assert.deepEqual(sanitizeDraft(config, [attribute(KEEP, "text")], viewTypeOf), {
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
      attribute(KEEP, "select", {
        config: { options: [{ color: "green", label: "Won", value: "won" }] },
      }),
      // A text column whose type changed upstream to a number.
      attribute(OTHER, "number"),
    ];
    assert.deepEqual(sanitizeDraft(draft, attributes, viewTypeOf).filter.conditions, [
      { attributeId: KEEP, operator: "inArray", value: ["won"] },
    ]);
  });

  test("keeps a condition still being filled in", () => {
    const draft: ViewConfig = {
      ...config,
      filter: { conditions: [{ attributeId: KEEP, operator: "iLike", value: "" }], join: "and" },
    };
    assert.deepEqual(
      sanitizeDraft(draft, [attribute(KEEP, "text")], viewTypeOf).filter,
      draft.filter,
    );
  });

  test("drops an option naming a field deleted elsewhere, and keeps an unknown type's", () => {
    const draft: ViewConfig = {
      ...config,
      options: { "acme/gantt": { start: OTHER }, "kanban/board": { groupBy: OTHER, x: 1 } },
    };
    assert.deepEqual(sanitizeDraft(draft, [attribute(KEEP, "text")], viewTypeOf).options, {
      "acme/gantt": { start: OTHER },
      "kanban/board": { x: 1 },
    });
  });
});
