import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { z } from "zod";

import { fieldRef, fieldRefOptions } from "../field/field-ref.ts";
import type { FilterVariant } from "../field/field-schema.ts";
import { hasLiveColumn } from "../field/field-schema.ts";
import type { viewCommonConfigSchema, ViewConfig, ViewField, ViewTypeSpec } from "./view-schema.ts";
import {
  commonConfigOf,
  createViewInput,
  emptyViewConfig,
  reorderViewsInput,
  sanitizeViewConfig,
  saveViewForEveryoneInput,
  updateViewInput,
  viewConfigPatchSchema,
  viewSchema,
} from "./view-schema.ts";

const NAME = "00000000-0000-4000-8000-000000000001";
const STAGE = "00000000-0000-4000-8000-000000000002";
const SCORE = "00000000-0000-4000-8000-000000000003";
const NOTE = "00000000-0000-4000-8000-000000000004";
const GONE = "00000000-0000-4000-8000-000000000005";
const DRIFTED = "00000000-0000-4000-8000-000000000006";
const PRIORITY = "00000000-0000-4000-8000-000000000007";
const META = "00000000-0000-4000-8000-000000000008";

const column = (id: string, type: string, extra: Partial<ViewField> = {}) =>
  ({
    config: {},
    missing: false,
    id,
    label: id,
    slug: id,
    type,
    ...extra,
  }) satisfies ViewField;

const fields: ViewField[] = [
  column(NAME, "text"),
  column(STAGE, "select", {
    config: {
      options: [
        { color: "gray", label: "Lead", value: "lead" },
        { color: "green", label: "Won", value: "won" },
      ],
    },
  }),
  column(SCORE, "number"),
  column(NOTE, "acme/note"),
  column(DRIFTED, "text", { missing: true }),
  column(PRIORITY, "select"),
  column(META, "json"),
];

const VARIANTS = new Map<string, FilterVariant>([
  ["number", "number"],
  ["select", "select"],
  ["text", "text"],
]);

const variantOf = (field: ViewField) =>
  (VARIANTS.get(field.type) ?? "text") satisfies FilterVariant;

const isSortable = (field: ViewField) => field.type !== "json";

const BOARD: ViewTypeSpec = {
  fieldRefs: fieldRefOptions(
    z.object({
      groupBy: fieldRef({ types: ["select"] }),
      shown: z.array(fieldRef()).default([]),
    }),
  ),
};

const viewTypeOf = (type: string) => (type === "kanban/board" ? BOARD : undefined);

const sanitize = (config: ViewConfig, kept: readonly ViewField[] = fields) =>
  sanitizeViewConfig(config, kept, { filterVariantOf: variantOf, isSortable, viewTypeOf });

const config = (parts: Partial<ViewConfig>) => ({ ...emptyViewConfig(), ...parts });

describe("sanitizeViewConfig", () => {
  it("drops every reference to a deleted field: its column, conditions and sorts", () => {
    const sanitized = sanitize(
      config({
        columns: [
          { field: NAME, hidden: false },
          { field: GONE, hidden: false, width: 200 },
        ],
        filter: {
          conditions: [
            { field: GONE, operator: "iLike", value: "x" },
            { field: NAME, operator: "isNotEmpty", value: "" },
          ],
          join: "or",
        },
        rowHeight: "tall",
        sorts: [
          { field: GONE, direction: "desc" },
          { field: NAME, direction: "asc" },
        ],
      }),
    );

    assert.deepEqual(sanitized, {
      columns: [{ field: NAME, hidden: false }],
      filter: {
        conditions: [{ field: NAME, operator: "isNotEmpty", value: "" }],
        join: "or",
      },
      options: {},
      rowHeight: "tall",
      sorts: [{ field: NAME, direction: "asc" }],
    });
  });

  it("drops conditions the field's type no longer takes, and removed options' values", () => {
    const { filter } = sanitize(
      config({
        filter: {
          conditions: [
            { field: SCORE, operator: "iLike", value: "x" },
            { field: SCORE, operator: "gt", value: "lots" },
            { field: SCORE, operator: "gt", value: "10" },
            { field: STAGE, operator: "inArray", value: ["won", "lost"] },
            { field: STAGE, operator: "eq", value: "lost" },
            { field: DRIFTED, operator: "iLike", value: "x" },
            { field: NOTE, operator: "iLike", value: "x" },
          ],
          join: "and",
        },
      }),
    );

    assert.deepEqual(filter.conditions, [
      { field: SCORE, operator: "gt", value: "10" },
      { field: STAGE, operator: "inArray", value: ["won"] },
      { field: NOTE, operator: "iLike", value: "x" },
    ]);
  });

  it("keeps an unfinished condition on a live field (an empty value always fits)", () => {
    const unfinished = [
      { field: SCORE, operator: "gt" as const, value: "" },
      { field: STAGE, operator: "inArray" as const, value: [] },
    ];

    assert.deepEqual(
      sanitize(config({ filter: { conditions: unfinished, join: "and" } })).filter.conditions,
      unfinished,
    );
  });

  it("sorts only by live columns of a type that sorts", () => {
    const { sorts } = sanitize(
      config({
        sorts: [
          { field: DRIFTED, direction: "asc" },
          { field: META, direction: "asc" },
          { field: SCORE, direction: "desc" },
        ],
      }),
    );

    assert.deepEqual(sorts, [{ field: SCORE, direction: "desc" }]);
  });

  it("keeps a path on a json field and a related field on a reference, nowhere else", () => {
    const COMPANY = "00000000-0000-4000-8000-000000000009";
    const nested = [...fields, column(COMPANY, "record_reference")];

    const kept = [
      { field: META, operator: "eq", path: ["address", "city"], value: "Berlin" },
      { field: META, operator: "isNotEmpty", path: ["tier"], value: "" },
      { field: COMPANY, operator: "iLike", related: "industry", value: "soft" },
    ] satisfies ViewConfig["filter"]["conditions"];

    const { filter } = sanitize(
      config({
        filter: {
          conditions: [
            ...kept,
            { field: NAME, operator: "eq", path: ["a"], value: "x" },
            { field: META, operator: "gt", path: ["a"], value: "1" },
            { field: NAME, operator: "eq", related: "industry", value: "x" },
          ],
          join: "and",
        },
      }),
      nested,
    );

    assert.deepEqual(filter.conditions, kept);
  });

  it("drops conditions on a type no longer known", () => {
    const { filter } = sanitizeViewConfig(
      config({
        filter: { conditions: [{ field: NOTE, operator: "iLike", value: "x" }], join: "and" },
      }),
      fields,
      {
        filterVariantOf: (field) => (field.id === NOTE ? undefined : variantOf(field)),
        isSortable,
        viewTypeOf,
      },
    );

    assert.deepEqual(filter.conditions, []);
  });

  it("drops a type's reference to a deleted field", () => {
    const stored = config({
      options: { "kanban/board": { groupBy: STAGE, hideEmptyGroups: true, shown: [NAME, GONE] } },
    });

    assert.deepEqual(sanitize(stored).options, {
      "kanban/board": { groupBy: STAGE, hideEmptyGroups: true, shown: [NAME] },
    });
    const withoutStage = fields.filter((field) => field.id !== STAGE);
    assert.deepEqual(sanitize(stored, withoutStage).options, {
      "kanban/board": { hideEmptyGroups: true, shown: [NAME] },
    });
  });

  it("keeps a type this build doesn't know verbatim", () => {
    const stored = config({ options: { "acme/gantt": { start: GONE, zoom: "week" } } });
    assert.deepEqual(sanitize(stored).options, stored.options);
  });

  it("returns each part it drops nothing from as given", () => {
    const stored = config({
      columns: [{ field: NAME, hidden: false }],
      filter: {
        conditions: [{ field: STAGE, operator: "inArray", value: ["won"] }],
        join: "and",
      },
      options: { "kanban/board": { groupBy: STAGE, shown: [NAME] } },
      sorts: [{ field: SCORE, direction: "desc" }],
    });

    const kept = sanitize(stored);
    assert.equal(kept.columns, stored.columns);
    assert.equal(kept.filter, stored.filter);
    assert.equal(kept.options, stored.options);
    assert.equal(kept.sorts, stored.sorts);

    const trimmed = sanitize(
      config({
        ...stored,
        filter: {
          conditions: [{ field: STAGE, operator: "inArray", value: ["won", "lost"] }],
          join: "and",
        },
      }),
    );

    assert.deepEqual(trimmed.filter.conditions, stored.filter.conditions);
    assert.equal(trimmed.columns, stored.columns);
  });
});

const fieldDescriptions = (parts: (typeof viewCommonConfigSchema)["shape"]) => [
  parts.columns.unwrap().element.shape.field.description,
  parts.filter.unwrap().shape.conditions.element.options[0].shape.field.description,
  parts.sorts.unwrap().element.shape.field.description,
];

describe("view config schemas", () => {
  it("every part has a default, so a config stored before a part existed still reads", () => {
    const empty = emptyViewConfig();
    assert.deepEqual(empty, {
      columns: [],
      filter: { conditions: [], join: "and" },
      options: {},
      rowHeight: "short",
      sorts: [],
    });
    empty.filter.conditions.push({ field: "a", operator: "isEmpty", value: "" });
    assert.deepEqual(emptyViewConfig().filter.conditions, [], "each parse has its own");
  });

  it("a patch changes only the common parts: options aren't one of its keys", () => {
    assert.deepEqual(Object.keys(viewConfigPatchSchema.shape).toSorted(), [
      "columns",
      "filter",
      "rowHeight",
      "sorts",
    ]);
    assert.deepEqual(viewConfigPatchSchema.parse({ options: { table: {} } }), {});
  });

  it("the common config is every part a view type shares: its options stay behind", () => {
    const board = { ...emptyViewConfig(), options: { "kanban/board": { groupBy: STAGE } } };
    assert.deepEqual(commonConfigOf(board), {
      columns: [],
      filter: { conditions: [], join: "and" },
      rowHeight: "short",
      sorts: [],
    });
  });

  it("a view's output names fields by the id it stores; a new view's config by any ref", () => {
    const [id, ref] = ["Field id", "Field slug or id"];
    assert.deepEqual(fieldDescriptions(viewSchema.shape.config.shape), [id, id, id]);
    const created = createViewInput.shape.config.unwrap().shape;
    assert.deepEqual(fieldDescriptions(created), [ref, ref, ref]);
  });

  it("a new view is a shared table unless it says otherwise", () => {
    assert.deepEqual(createViewInput.parse({ name: "Mine", object: "deals" }), {
      name: "Mine",
      object: "deals",
      type: "table",
    });
    assert.equal(
      createViewInput.safeParse({ name: "x", object: "deals", type: "/board" }).success,
      false,
    );
  });

  it("a reorder names one to 500 views", () => {
    assert.equal(reorderViewsInput.safeParse({ object: "deals", views: [] }).success, false);
    assert.equal(reorderViewsInput.safeParse({ object: "deals", views: ["All"] }).success, true);
    const many = Array.from({ length: 501 }, (_, index) => `View ${index}`);
    assert.equal(reorderViewsInput.safeParse({ object: "deals", views: many }).success, false);
  });
});

describe("changes for one person and for everyone", () => {
  it("resets parts by path, or all of them", () => {
    const ref = { object: "deals", view: "All" };
    assert.equal(updateViewInput.safeParse({ ...ref, reset: true }).success, true);
    assert.equal(
      updateViewInput.safeParse({ ...ref, reset: ["sorts", "column:stage"] }).success,
      true,
    );
    assert.equal(updateViewInput.safeParse({ ...ref, reset: [] }).success, false);
    assert.equal(updateViewInput.safeParse({ ...ref, reset: ["Sorts!"] }).success, false);
  });

  it("renames only for everyone", () => {
    const ref = { object: "deals", view: "All" };
    assert.equal(updateViewInput.safeParse({ ...ref, name: "Renamed" }).success, true);
    assert.equal("name" in updateViewInput.parse({ ...ref, name: "Renamed" }), false);
    assert.equal(saveViewForEveryoneInput.parse({ ...ref, name: "Renamed" }).name, "Renamed");
    assert.equal(saveViewForEveryoneInput.safeParse({ ...ref, promote: true }).success, true);
  });
});

describe("hasLiveColumn", () => {
  it("takes live columns, not a column gone from its table", () => {
    assert.deepEqual(
      fields.flatMap((field) => (hasLiveColumn(field) ? [field.id] : [])),
      [NAME, STAGE, SCORE, NOTE, PRIORITY, META],
    );
  });
});
