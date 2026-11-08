import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Layers } from "../layer/layer-schema";
import { liveMine, promote, valuesOf, withEveryone, withMine } from "../layer/layers";
import {
  layoutDocOf,
  layoutFieldsOf,
  orderPath,
  promotablePaths,
  sectionPath,
} from "./layout-layer";
import {
  ACTIVITY,
  doc,
  EVIDENCE,
  FIELDS,
  parseOptions,
  RECORD_SECTIONS,
  RELATED,
} from "./layout.fixture";
import { EMPTY_LAYOUT_DOC } from "./layout-schema";
import { resolveLayout } from "./resolve-layout";

const ARRANGED = doc({
  items: {
    [EVIDENCE]: { hidden: false, slot: "record.tabs" },
    [FIELDS]: { options: { attributes: ["name"] } },
    [RELATED]: { hidden: true },
  },
  order: { "record.aside": [RELATED, FIELDS], "record.tabs": [EVIDENCE, ACTIVITY] },
});

describe("layout layer fields", () => {
  test("a document round-trips through its fields", () => {
    assert.deepEqual(layoutDocOf(layoutFieldsOf(ARRANGED)), ARRANGED);
    assert.deepEqual(layoutDocOf(layoutFieldsOf(EMPTY_LAYOUT_DOC)), EMPTY_LAYOUT_DOC);
  });

  test("an item is a section path, a pinned order an order path", () => {
    assert.deepEqual(
      layoutFieldsOf(
        doc({ items: { [RELATED]: { hidden: true } }, order: { "record.aside": [FIELDS] } }),
      ),
      {
        [orderPath("record.aside")]: [FIELDS],
        [sectionPath(RELATED)]: { hidden: true },
      },
    );
  });

  test("fields whose key or value no longer parses are left out", () => {
    assert.deepEqual(
      layoutDocOf({
        [orderPath("record.aside")]: "fields",
        [sectionPath("fields")]: { hidden: true },
        [sectionPath(FIELDS)]: { hidden: "yes" },
        [sectionPath(RELATED)]: { hidden: true },
        "order:record.sidebar": [FIELDS],
        sorts: [],
      }),
      doc({ items: { [RELATED]: { hidden: true } } }),
    );
  });

  test("the me document is the live Just-me fields, resolved over Everyone's", () => {
    const everyone = withEveryone(
      {},
      { set: layoutFieldsOf(doc({ items: { [RELATED]: { hidden: true } } })) },
    );
    const layers: Layers = {
      everyone,
      me: withMine({ everyone, me: {} }, { set: { [sectionPath(RELATED)]: { hidden: false } } }),
    };
    const resolved = resolveLayout({
      contributions: RECORD_SECTIONS,
      layers: {
        everyone: layoutDocOf(valuesOf(everyone)),
        me: layoutDocOf(valuesOf(liveMine(layers))),
      },
      parseOptions,
      surface: "record",
    });
    const related = resolved.slots
      .flatMap((slot) => slot.sections)
      .find((section) => section.id === RELATED);
    assert.equal(related?.shown, true);
    assert.equal(related?.setBy, "me");
  });
});

describe("promotablePaths", () => {
  const me = withMine({ everyone: {}, me: {} }, { set: layoutFieldsOf(ARRANGED) });

  test("a section's item, and every pinned order that names it", () => {
    assert.deepEqual(promotablePaths(me, [FIELDS]), [
      orderPath("record.aside"),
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
        order: { "record.aside": [RELATED, FIELDS] },
      }),
    );
    assert.deepEqual(Object.keys(promoted.me).toSorted(), [
      orderPath("record.tabs"),
      sectionPath(EVIDENCE),
      sectionPath(FIELDS),
    ]);
  });
});
