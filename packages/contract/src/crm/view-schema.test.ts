import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { attributeRef, attributeRefFields } from "./attribute-ref";
import type { FilterVariant } from "./attribute-schema";
import { isFilterableAttribute } from "./attribute-schema";
import type { ViewAttribute, ViewConfig, ViewTypeSpec } from "./view-schema";
import {
  createViewInput,
  emptyViewConfig,
  isOlderTurn,
  reorderViewsInput,
  sanitizeViewConfig,
  viewConfigPatchSchema,
  viewConfigSchema,
} from "./view-schema";
import { z } from "zod";

const NAME = "00000000-0000-4000-8000-000000000001";
const STAGE = "00000000-0000-4000-8000-000000000002";
const SCORE = "00000000-0000-4000-8000-000000000003";
const NOTE = "00000000-0000-4000-8000-000000000004";
const GONE = "00000000-0000-4000-8000-000000000005";
const DRIFTED = "00000000-0000-4000-8000-000000000006";
const PRIORITY = "00000000-0000-4000-8000-000000000007";
const META = "00000000-0000-4000-8000-000000000008";

const column = (id: string, type: string, extra: Partial<ViewAttribute> = {}): ViewAttribute => ({
  columnName: id,
  config: {},
  drift: "ok",
  id,
  label: id,
  slug: id,
  sourceType: "text",
  storage: "column",
  type,
  ...extra,
});

const attributes: ViewAttribute[] = [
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
  { ...column(NOTE, "ai-enrich/ai"), columnName: null, sourceType: null, storage: "overlay" },
  column(DRIFTED, "text", { drift: "missing" }),
  column(PRIORITY, "select"),
  column(META, "json"),
];

/** The filter variants of the types these attributes use; plugin types filter as text. */
const VARIANTS = new Map<string, FilterVariant>([
  ["number", "number"],
  ["select", "select"],
  ["text", "text"],
]);
const variantOf = (attribute: ViewAttribute): FilterVariant =>
  VARIANTS.get(attribute.type) ?? "text";
/** JSON values don't sort; every other type here does. */
const isSortable = (attribute: ViewAttribute) => attribute.type !== "json";

/** A board's options, as the kanban plugin declares them. */
const BOARD: ViewTypeSpec = {
  attributeRefs: attributeRefFields(
    z.object({
      groupBy: attributeRef({ types: ["select"] }),
      shown: z.array(attributeRef()).default([]),
    }),
  ),
};
const viewTypeOf = (type: string) => (type === "kanban/board" ? BOARD : undefined);

const sanitize = (config: ViewConfig, kept: readonly ViewAttribute[] = attributes) =>
  sanitizeViewConfig(config, kept, { filterVariantOf: variantOf, isSortable, viewTypeOf });

const config = (parts: Partial<ViewConfig>): ViewConfig => ({ ...emptyViewConfig(), ...parts });

describe("sanitizeViewConfig", () => {
  it("drops every reference to a deleted attribute: its column, conditions and sorts", () => {
    const sanitized = sanitize(
      config({
        columns: [
          { attributeId: NAME, hidden: false },
          { attributeId: GONE, hidden: false, width: 200 },
        ],
        filter: {
          conditions: [
            { attributeId: GONE, operator: "iLike", value: "x" },
            { attributeId: NAME, operator: "isNotEmpty", value: "" },
          ],
          join: "or",
        },
        rowHeight: "tall",
        sorts: [
          { attributeId: GONE, direction: "desc" },
          { attributeId: NAME, direction: "asc" },
        ],
      }),
    );
    assert.deepEqual(sanitized, {
      columns: [{ attributeId: NAME, hidden: false }],
      filter: {
        conditions: [{ attributeId: NAME, operator: "isNotEmpty", value: "" }],
        join: "or",
      },
      options: {},
      rowHeight: "tall",
      sorts: [{ attributeId: NAME, direction: "asc" }],
    });
  });

  it("drops conditions the attribute's type no longer takes, and removed options' values", () => {
    const { filter } = sanitize(
      config({
        filter: {
          conditions: [
            // A text operator on what is now a number.
            { attributeId: SCORE, operator: "iLike", value: "x" },
            // A number filter whose value isn't one.
            { attributeId: SCORE, operator: "gt", value: "lots" },
            { attributeId: SCORE, operator: "gt", value: "10" },
            // "lost" was removed from the options; the list keeps the rest.
            { attributeId: STAGE, operator: "inArray", value: ["won", "lost"] },
            { attributeId: STAGE, operator: "eq", value: "lost" },
            // A column the source table no longer has.
            { attributeId: DRIFTED, operator: "iLike", value: "x" },
            // Overlay attributes filter (in our database).
            { attributeId: NOTE, operator: "iLike", value: "x" },
          ],
          join: "and",
        },
      }),
    );
    assert.deepEqual(filter.conditions, [
      { attributeId: SCORE, operator: "gt", value: "10" },
      { attributeId: STAGE, operator: "inArray", value: ["won"] },
      { attributeId: NOTE, operator: "iLike", value: "x" },
    ]);
  });

  it("keeps an unfinished condition on a live attribute (an empty value always fits)", () => {
    const unfinished = [
      { attributeId: SCORE, operator: "gt" as const, value: "" },
      { attributeId: STAGE, operator: "inArray" as const, value: [] },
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
          { attributeId: NOTE, direction: "asc" },
          { attributeId: DRIFTED, direction: "asc" },
          { attributeId: META, direction: "asc" },
          { attributeId: SCORE, direction: "desc" },
        ],
      }),
    );
    assert.deepEqual(sorts, [{ attributeId: SCORE, direction: "desc" }]);
  });

  it("drops conditions on a type no longer known", () => {
    const { filter } = sanitizeViewConfig(
      config({
        filter: { conditions: [{ attributeId: NOTE, operator: "iLike", value: "x" }], join: "and" },
      }),
      attributes,
      {
        filterVariantOf: (attribute) => (attribute.id === NOTE ? undefined : variantOf(attribute)),
        isSortable,
        viewTypeOf,
      },
    );
    assert.deepEqual(filter.conditions, []);
  });

  it("drops a type's reference to a deleted attribute, and one whose type it no longer takes", () => {
    const stored = config({
      options: { "kanban/board": { groupBy: STAGE, hideEmptyGroups: true, shown: [NAME, GONE] } },
    });
    assert.deepEqual(sanitize(stored).options, {
      "kanban/board": { groupBy: STAGE, hideEmptyGroups: true, shown: [NAME] },
    });
    // Stage deleted: the board has no group-by field left; the rest of its options stay.
    const withoutStage = attributes.filter((attribute) => attribute.id !== STAGE);
    assert.deepEqual(sanitize(stored, withoutStage).options, {
      "kanban/board": { hideEmptyGroups: true, shown: [NAME] },
    });
    // Stage retyped to text: a board groups by select fields only.
    const retyped = attributes.map((attribute) =>
      attribute.id === STAGE ? { ...attribute, type: "text" } : attribute,
    );
    assert.deepEqual(sanitize(stored, retyped).options, {
      "kanban/board": { hideEmptyGroups: true, shown: [NAME] },
    });
  });

  it("keeps a type this build doesn't know verbatim", () => {
    const stored = config({ options: { "acme/gantt": { start: GONE, zoom: "week" } } });
    assert.deepEqual(sanitize(stored).options, stored.options);
  });
});

describe("view config schemas", () => {
  it("options default to {}, so a config stored before a type had any still reads", () => {
    const parsed = viewConfigSchema.parse({});
    assert.deepEqual(parsed, emptyViewConfig());
  });

  it("a patch changes only the shared parts: options aren't one of its keys", () => {
    assert.deepEqual(Object.keys(viewConfigPatchSchema.shape).toSorted(), [
      "columns",
      "filter",
      "rowHeight",
      "sorts",
    ]);
    assert.deepEqual(viewConfigPatchSchema.parse({ options: { table: {} } }), {});
  });

  it("a new view is a shared table unless it says otherwise", () => {
    assert.deepEqual(createViewInput.parse({ name: "Mine", object: "deals" }), {
      name: "Mine",
      object: "deals",
      personal: false,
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

describe("isOlderTurn", () => {
  const second = { draft: "one", turn: 2 };

  it("orders the turns of one draft", () => {
    assert.equal(isOlderTurn({ draft: "one", turn: 1 }, second), true);
    assert.equal(isOlderTurn(second, second), false);
    assert.equal(isOlderTurn({ draft: "one", turn: 3 }, second), false);
  });

  it("orders nothing else: another draft's turn, or no turn at all", () => {
    assert.equal(isOlderTurn({ draft: "two", turn: 1 }, second), false);
    assert.equal(isOlderTurn(null, second), false);
    assert.equal(isOlderTurn(second, null), false);
  });
});

describe("isFilterableAttribute", () => {
  it("takes overlay attributes and live columns, not a column gone from its table", () => {
    assert.deepEqual(
      attributes.filter(isFilterableAttribute).map((attribute) => attribute.id),
      [NAME, STAGE, SCORE, NOTE, PRIORITY, META],
    );
  });
});
