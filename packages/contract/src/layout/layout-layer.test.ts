import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { promote, valuesOf, withMine } from "../layer/layers";
import {
  layoutDocOf,
  layoutValuesOf,
  orderPath,
  promotablePaths,
  sectionPath,
} from "./layout-layer";
import { ACTIVITY, doc, NOTES, FIELDS, RELATED } from "./layout.fixture";
import { EMPTY_LAYOUT_DOC } from "./layout-schema";

const ARRANGED = doc({
  items: {
    [FIELDS]: { options: { fields: ["name"] } },
    [NOTES]: { hidden: false, slot: "record.tabs" },
    [RELATED]: { hidden: true },
  },
  order: { "record.sidebar": [RELATED, FIELDS], "record.tabs": [NOTES, ACTIVITY] },
});

describe("layout layer values", () => {
  test("a document round-trips through its values", () => {
    assert.deepEqual(layoutDocOf(layoutValuesOf(ARRANGED)), ARRANGED);
    assert.deepEqual(layoutDocOf(layoutValuesOf(EMPTY_LAYOUT_DOC)), EMPTY_LAYOUT_DOC);
  });

  test("an item is a section path, a pinned order an order path", () => {
    assert.deepEqual(
      layoutValuesOf(
        doc({ items: { [RELATED]: { hidden: true } }, order: { "record.sidebar": [FIELDS] } }),
      ),
      {
        [orderPath("record.sidebar")]: [FIELDS],
        [sectionPath(RELATED)]: { hidden: true },
      },
    );
  });

  test("paths whose key or value no longer parse are left out", () => {
    assert.deepEqual(
      layoutDocOf({
        [orderPath("record.sidebar")]: "fields",
        [sectionPath("fields")]: { hidden: true },
        [sectionPath(FIELDS)]: { hidden: "yes" },
        [sectionPath(RELATED)]: { hidden: true },
        "order:record.column": [FIELDS],
        sorts: [],
      }),
      doc({ items: { [RELATED]: { hidden: true } } }),
    );
  });
});

describe("promotablePaths", () => {
  const me = withMine({ everyone: {}, me: {} }, { set: layoutValuesOf(ARRANGED) });

  test("a section's item, and every pinned order that names it", () => {
    assert.deepEqual(promotablePaths(me, [FIELDS]), [
      orderPath("record.sidebar"),
      sectionPath(FIELDS),
    ]);
    assert.deepEqual(promotablePaths(me, [ACTIVITY]), [orderPath("record.tabs")]);
    assert.deepEqual(promotablePaths(me, ["zeta/notes"]), []);
  });

  test("promoting them saves those sections for everyone and leaves the rest mine", () => {
    const promoted = promote({ everyone: {}, me }, promotablePaths(me, [RELATED]));
    assert.deepEqual(
      layoutDocOf(valuesOf(promoted.everyone)),
      doc({
        items: { [RELATED]: { hidden: true } },
        order: { "record.sidebar": [RELATED, FIELDS] },
      }),
    );
    assert.deepEqual(Object.keys(promoted.me).toSorted(), [
      orderPath("record.tabs"),
      sectionPath(FIELDS),
      sectionPath(NOTES),
    ]);
  });
});
