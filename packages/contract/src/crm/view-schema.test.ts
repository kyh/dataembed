import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { FilterVariant } from "./attribute-schema";
import { isFilterableAttribute } from "./attribute-schema";
import type { ViewAttribute, ViewConfig } from "./view-schema";
import { sanitizeViewConfig } from "./view-schema";

const NAME = "00000000-0000-4000-8000-000000000001";
const STAGE = "00000000-0000-4000-8000-000000000002";
const SCORE = "00000000-0000-4000-8000-000000000003";
const NOTE = "00000000-0000-4000-8000-000000000004";
const GONE = "00000000-0000-4000-8000-000000000005";
const DRIFTED = "00000000-0000-4000-8000-000000000006";

const column = (id: string, type: string, extra: Partial<ViewAttribute> = {}): ViewAttribute => ({
  columnName: id,
  config: {},
  drift: "ok",
  id,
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
];

/** The core types' filter variants these attributes use; plugin types filter as text. */
const VARIANTS = new Map<string, FilterVariant>([
  ["number", "number"],
  ["select", "select"],
  ["text", "text"],
]);
const variantOf = (attribute: ViewAttribute): FilterVariant =>
  VARIANTS.get(attribute.type) ?? "text";

const sanitize = (config: ViewConfig) => sanitizeViewConfig(config, attributes, variantOf);

const config = (parts: Partial<ViewConfig>): ViewConfig => ({
  columns: [],
  filter: { conditions: [], join: "and" },
  rowHeight: "short",
  sorts: [],
  ...parts,
});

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

  it("sorts only by live columns", () => {
    const { sorts } = sanitize(
      config({
        sorts: [
          { attributeId: NOTE, direction: "asc" },
          { attributeId: DRIFTED, direction: "asc" },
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
      (attribute) => (attribute.id === NOTE ? undefined : variantOf(attribute)),
    );
    assert.deepEqual(filter.conditions, []);
  });
});

describe("isFilterableAttribute", () => {
  it("takes overlay attributes and live columns, not a column gone from its table", () => {
    assert.deepEqual(
      attributes.filter(isFilterableAttribute).map((attribute) => attribute.id),
      [NAME, STAGE, SCORE, NOTE],
    );
  });
});
