import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AppliedOps, ApplyLayoutOpsInput } from "./apply-layout-ops";
import { applyLayoutOps, describeLayoutOp, withoutSection } from "./apply-layout-ops";
import type { LayoutDoc, LayoutOp } from "./layout-schema";
import { EMPTY_LAYOUT_DOC, MAX_LAYOUT_SECTIONS, MAX_SECTION_OPTIONS_CHARS } from "./layout-schema";
import {
  ACTIVITY,
  doc,
  DOCK,
  EVIDENCE,
  FIELDS,
  parseOptions,
  RECORD_SECTIONS,
  RELATED,
  section,
  SHELL_SECTIONS,
} from "./layout.fixture";

const apply = (ops: LayoutOp[], overrides: Partial<ApplyLayoutOpsInput> = {}) =>
  applyLayoutOps({
    audience: "everyone",
    contributions: RECORD_SECTIONS,
    layers: { everyone: EMPTY_LAYOUT_DOC, me: EMPTY_LAYOUT_DOC },
    ops,
    parseOptions,
    surface: "record",
    ...overrides,
  });

const applied = (result: AppliedOps): LayoutDoc => {
  assert.ok(result.ok, result.ok ? "" : result.message);
  return result.doc;
};

const refused = (result: AppliedOps) => {
  assert.equal(result.ok, false);
  return result.ok ? { index: -1, message: "" } : result;
};

describe("applyLayoutOps", () => {
  test("hide and show set an item's visibility", () => {
    assert.deepEqual(applied(apply([{ id: RELATED, op: "hide" }])), {
      items: { [RELATED]: { hidden: true } },
      order: {},
    });
    assert.deepEqual(applied(apply([{ id: EVIDENCE, op: "show" }])), {
      items: { [EVIDENCE]: { hidden: false } },
      order: {},
    });
  });

  test("move writes the slot's whole sequence: before, after, or at the end", () => {
    assert.deepEqual(applied(apply([{ before: FIELDS, id: RELATED, op: "move" }])).order, {
      "record.aside": [RELATED, FIELDS],
    });
    assert.deepEqual(applied(apply([{ after: RELATED, id: FIELDS, op: "move" }])).order, {
      "record.aside": [RELATED, FIELDS],
    });
    assert.deepEqual(applied(apply([{ id: FIELDS, op: "move" }])).order, {
      "record.aside": [RELATED, FIELDS],
    });
  });

  test("a move to another slot updates both order lists and the item's slot", () => {
    const moved = applied(
      apply([{ after: FIELDS, id: ACTIVITY, op: "move", slot: "record.aside" }], {
        layers: { everyone: doc({ order: { "record.tabs": [ACTIVITY] } }), me: doc() },
      }),
    );
    assert.deepEqual(moved, {
      items: { [ACTIVITY]: { slot: "record.aside" } },
      order: { "record.aside": [FIELDS, ACTIVITY, RELATED] },
    });
  });

  test("show with a place shows the section and moves it there", () => {
    assert.deepEqual(
      applied(apply([{ before: ACTIVITY, id: EVIDENCE, op: "show", slot: "record.tabs" }])),
      {
        items: { [EVIDENCE]: { hidden: false } },
        order: { "record.tabs": [EVIDENCE, ACTIVITY] },
      },
    );
  });

  test("a reset empties the layer, or forgets one section; later ops apply on top", () => {
    const everyone = doc({
      items: { [FIELDS]: { options: { attributes: ["a1"] } }, [RELATED]: { hidden: true } },
      order: { "record.aside": [RELATED, FIELDS] },
    });
    const layers = { everyone, me: doc() };
    assert.deepEqual(applied(apply([{ op: "reset" }], { layers })), EMPTY_LAYOUT_DOC);
    assert.deepEqual(applied(apply([{ id: RELATED, op: "reset" }], { layers })), {
      items: { [FIELDS]: { options: { attributes: ["a1"] } } },
      order: { "record.aside": [FIELDS] },
    });
    assert.deepEqual(applied(apply([{ op: "reset" }, { id: ACTIVITY, op: "hide" }], { layers })), {
      items: { [ACTIVITY]: { hidden: true } },
      order: {},
    });
    // An entry no plugin declares any more can be reset away.
    const orphan = doc({ items: { "gone/panel": { hidden: true } } });
    assert.deepEqual(
      applied(
        apply([{ id: "gone/panel", op: "reset" }], { layers: { everyone: orphan, me: doc() } }),
      ),
      EMPTY_LAYOUT_DOC,
    );
  });

  test("the me layer reads where everyone's put the sections", () => {
    const everyone = doc({ order: { "record.aside": [RELATED, FIELDS] } });
    const mine = applied(
      apply([{ id: RELATED, op: "move" }], { audience: "me", layers: { everyone, me: doc() } }),
    );
    assert.deepEqual(mine.order, { "record.aside": [FIELDS, RELATED] });
  });

  test("an op that can't apply is refused with its index", () => {
    const outside = refused(
      apply([
        { id: RELATED, op: "hide" },
        { after: ACTIVITY, id: FIELDS, op: "move" },
      ]),
    );
    assert.equal(outside.index, 1);
    assert.match(outside.message, /^ops\[1\] \(move\): Activity isn't in Record sidebar/u);
    const unknown = refused(apply([{ id: "core-record/activty", op: "move" }]));
    assert.equal(unknown.index, 0);
    assert.equal(
      unknown.message,
      `ops[0] (move): "core-record/activty" isn't a section of the record page. Its sections: ${FIELDS}, ${RELATED}, ${ACTIVITY}, ${EVIDENCE}.`,
    );
    const exclusive = refused(
      apply([{ id: DOCK, op: "move", slot: "shell.sidebar" }], {
        contributions: SHELL_SECTIONS,
        surface: "shell",
      }),
    );
    assert.match(exclusive.message, /holds one section/u);
    const empty = refused(apply([{ id: FIELDS, op: "hide" }], { contributions: [] }));
    assert.match(empty.message, /isn't a section of the record page\. Its sections: none\.$/u);
    const elsewhere = refused(apply([{ id: FIELDS, op: "move", slot: "home.main" }]));
    assert.match(elsewhere.message, /Home isn't part of the record page/u);
  });

  test("configure validates the options and their size; they are stored as given", () => {
    assert.deepEqual(
      applied(apply([{ id: FIELDS, op: "configure", options: { attributes: ["a2"] } }])).items,
      { [FIELDS]: { options: { attributes: ["a2"] } } },
    );
    const invalid = refused(apply([{ id: FIELDS, op: "configure", options: { attributes: 3 } }]));
    assert.match(
      invalid.message,
      /^ops\[0\] \(configure\): The options of Fields don't fit: attributes is a list/u,
    );
    const large = refused(
      apply([
        {
          id: FIELDS,
          op: "configure",
          options: { attributes: ["x".repeat(MAX_SECTION_OPTIONS_CHARS)] },
        },
      ]),
    );
    assert.match(large.message, /over 16,000 characters/u);
  });

  test("a workspace plugin's section takes no options, but moves and hides like any", () => {
    const chart = "ws-pipeline/chart";
    const contributions = [
      ...RECORD_SECTIONS,
      section(chart, { order: 30, rank: 20, slot: "record.aside", title: "Pipeline" }),
    ];
    const configure = refused(
      apply([{ id: chart, op: "configure", options: {} }], { contributions }),
    );
    assert.match(configure.message, /^ops\[0\] \(configure\): Pipeline is a workspace plugin's/u);
    assert.deepEqual(
      applied(
        apply(
          [
            { before: FIELDS, id: chart, op: "move" },
            { id: chart, op: "hide" },
          ],
          { contributions },
        ),
      ),
      { items: { [chart]: { hidden: true } }, order: { "record.aside": [chart, FIELDS, RELATED] } },
    );
  });

  test("a layer changes at most 100 sections", () => {
    const many = Array.from({ length: MAX_LAYOUT_SECTIONS + 1 }, (_, index) =>
      section(`bulk/s${index}`, { order: index, slot: "record.aside", title: `S${index}` }),
    );
    const full = doc({
      items: Object.fromEntries(many.slice(1).map(({ id }) => [id, { hidden: true }])),
    });
    const over = refused(
      apply([{ id: "bulk/s0", op: "hide" }], {
        contributions: many,
        layers: { everyone: full, me: doc() },
      }),
    );
    assert.match(over.message, /at most 100 sections/u);
  });

  test("the result is normalized: no empty items or order lists", () => {
    const everyone = doc({ items: { [RELATED]: {} }, order: { "record.tabs": [] } });
    assert.deepEqual(
      applied(apply([{ id: FIELDS, op: "hide" }], { layers: { everyone, me: doc() } })),
      { items: { [FIELDS]: { hidden: true } }, order: {} },
    );
  });
});

describe("withoutSection and describeLayoutOp", () => {
  test("withoutSection drops the item and every pinned place", () => {
    assert.deepEqual(
      withoutSection(
        doc({
          items: { [ACTIVITY]: { slot: "record.aside" }, [RELATED]: { hidden: true } },
          order: { "record.aside": [ACTIVITY, FIELDS], "record.tabs": [ACTIVITY] },
        }),
        ACTIVITY,
      ),
      { items: { [RELATED]: { hidden: true } }, order: { "record.aside": [FIELDS] } },
    );
  });

  test("each op reads as a line", () => {
    const titles = new Map([
      [ACTIVITY, "Activity"],
      [FIELDS, "Fields"],
      [RELATED, "Related records"],
    ]);
    const titleOf = (id: string) => titles.get(id) ?? id;
    const lines = (
      [
        { id: RELATED, op: "hide" },
        { id: RELATED, op: "show" },
        { after: FIELDS, id: ACTIVITY, op: "move", slot: "record.aside" },
        { before: FIELDS, id: RELATED, op: "move" },
        { id: RELATED, op: "move" },
        { id: FIELDS, op: "configure", options: {} },
        { id: RELATED, op: "reset" },
        { op: "reset" },
      ] satisfies LayoutOp[]
    ).map((op) => describeLayoutOp(op, titleOf));
    assert.deepEqual(lines, [
      "Hide Related records",
      "Show Related records",
      "Move Activity to the sidebar, after Fields",
      "Move Related records before Fields",
      "Move Related records to the end",
      "Configure Fields",
      "Reset Related records",
      "Reset the whole layout",
    ]);
  });
});
