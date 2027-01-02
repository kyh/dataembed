import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AppliedOps, ApplyLayoutOpsInput } from "./apply-layout-ops.ts";
import { applyLayoutOps } from "./apply-layout-ops.ts";
import type { LayoutOp } from "./layout-schema.ts";
import {
  EMPTY_LAYOUT_DOC,
  MAX_LAYOUT_SECTIONS,
  MAX_SECTION_OPTIONS_CHARS,
} from "./layout-schema.ts";
import {
  ACTIVITY,
  doc,
  DOCK,
  FIELDS,
  NOTES,
  parseOptions,
  RECORD_SECTIONS,
  RELATED,
  section,
  SHELL_SECTIONS,
} from "./layout.fixture.ts";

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

const applied = (result: AppliedOps) => {
  assert.ok(result.ok, result.ok ? "" : result.message);

  return result.doc;
};

const refused = (result: AppliedOps) => {
  assert.ok(!result.ok);

  return result.message;
};

describe("applyLayoutOps", () => {
  test("the frame is the shell's alone, and a whole reset keeps it", () => {
    const framed = applied(
      apply([{ frame: "editor", op: "frame" }, { op: "reset" }], {
        contributions: SHELL_SECTIONS,
        surface: "shell",
      }),
    );

    assert.deepEqual(framed, { ...EMPTY_LAYOUT_DOC, frame: "editor" });
    assert.match(refused(apply([{ frame: "editor", op: "frame" }])), /pick it on the shell/u);
  });

  test("hide and show set an item's visibility", () => {
    assert.deepEqual(applied(apply([{ id: RELATED, op: "hide" }])), {
      items: { [RELATED]: { hidden: true } },
      order: {},
    });
    assert.deepEqual(applied(apply([{ id: NOTES, op: "show" }])), {
      items: { [NOTES]: { hidden: false } },
      order: {},
    });
  });

  test("move writes the place's whole sequence: before, after, or at the end", () => {
    assert.deepEqual(applied(apply([{ before: FIELDS, id: RELATED, op: "move" }])).order, {
      "record.side": [RELATED, FIELDS],
    });
    assert.deepEqual(applied(apply([{ after: RELATED, id: FIELDS, op: "move" }])).order, {
      "record.side": [RELATED, FIELDS],
    });
    assert.deepEqual(applied(apply([{ id: FIELDS, op: "move" }])).order, {
      "record.side": [RELATED, FIELDS],
    });
  });

  test("a move to another place updates both order lists and the item's place", () => {
    const moved = applied(
      apply([{ after: FIELDS, id: ACTIVITY, op: "move", place: "record.side" }], {
        layers: { everyone: doc({ order: { "record.tabs": [ACTIVITY] } }), me: doc() },
      }),
    );

    assert.deepEqual(moved, {
      items: { [ACTIVITY]: { place: "record.side" } },
      order: { "record.side": [FIELDS, ACTIVITY, RELATED] },
    });
  });

  test("show with a place shows the section and moves it there", () => {
    assert.deepEqual(
      applied(apply([{ before: ACTIVITY, id: NOTES, op: "show", place: "record.tabs" }])),
      {
        items: { [NOTES]: { hidden: false } },
        order: { "record.tabs": [NOTES, ACTIVITY] },
      },
    );
  });

  test("a reset empties the layer, or forgets one section; later ops apply on top", () => {
    const everyone = doc({
      items: { [FIELDS]: { options: { fields: ["a1"] } }, [RELATED]: { hidden: true } },
      order: { "record.side": [RELATED, FIELDS], "record.tabs": [RELATED] },
    });

    const layers = { everyone, me: doc() };
    assert.deepEqual(applied(apply([{ op: "reset" }], { layers })), EMPTY_LAYOUT_DOC);
    assert.deepEqual(applied(apply([{ id: RELATED, op: "reset" }], { layers })), {
      items: { [FIELDS]: { options: { fields: ["a1"] } } },
      order: { "record.side": [FIELDS] },
    });
    assert.deepEqual(applied(apply([{ op: "reset" }, { id: ACTIVITY, op: "hide" }], { layers })), {
      items: { [ACTIVITY]: { hidden: true } },
      order: {},
    });
    const orphan = doc({ items: { "gone/panel": { hidden: true } } });
    assert.deepEqual(
      applied(
        apply([{ id: "gone/panel", op: "reset" }], { layers: { everyone: orphan, me: doc() } }),
      ),
      EMPTY_LAYOUT_DOC,
    );
  });

  test("the me layer reads where everyone's put the sections", () => {
    const everyone = doc({ order: { "record.side": [RELATED, FIELDS] } });

    const mine = applied(
      apply([{ id: RELATED, op: "move" }], { audience: "me", layers: { everyone, me: doc() } }),
    );

    assert.deepEqual(mine.order, { "record.side": [FIELDS, RELATED] });
  });

  test("an op that can't apply is refused, named by its index", () => {
    const outside = refused(
      apply([
        { id: RELATED, op: "hide" },
        { after: ACTIVITY, id: FIELDS, op: "move" },
      ]),
    );

    assert.match(outside, /^ops\[1\] \(move\): Activity isn't in Record side/u);
    const unknown = refused(apply([{ id: "core-record/activty", op: "move" }]));
    assert.equal(
      unknown,
      `ops[0] (move): "core-record/activty" isn't a section of the record page. Its sections: ${FIELDS}, ${RELATED}, ${ACTIVITY}, ${NOTES}.`,
    );

    const exclusive = refused(
      apply([{ id: DOCK, op: "move", place: "sidebar" }], {
        contributions: SHELL_SECTIONS,
        surface: "shell",
      }),
    );

    assert.match(exclusive, /holds one section/u);
    const empty = refused(apply([{ id: FIELDS, op: "hide" }], { contributions: [] }));
    assert.match(empty, /isn't a section of the record page\. Its sections: none\.$/u);
    const elsewhere = refused(apply([{ id: FIELDS, op: "move", place: "home" }]));
    assert.match(elsewhere, /Home isn't part of the record page/u);
  });

  test("configure validates the options and their size; they are stored as given", () => {
    assert.deepEqual(
      applied(apply([{ id: FIELDS, op: "configure", options: { fields: ["a2"] } }])).items,
      { [FIELDS]: { options: { fields: ["a2"] } } },
    );
    const invalid = refused(apply([{ id: FIELDS, op: "configure", options: { fields: 3 } }]));
    assert.match(
      invalid,
      /^ops\[0\] \(configure\): The options of Fields don't fit: fields is a list/u,
    );

    const large = refused(
      apply([
        {
          id: FIELDS,
          op: "configure",
          options: { fields: ["x".repeat(MAX_SECTION_OPTIONS_CHARS)] },
        },
      ]),
    );

    assert.match(large, /over 16,000 characters/u);
  });

  test("a workspace plugin's section takes no options, but moves and hides like any", () => {
    const chart = "ws-pipeline/chart";

    const contributions = [
      ...RECORD_SECTIONS,
      section(chart, { order: 30, rank: 20, place: "record.side", title: "Pipeline" }),
    ];

    const configure = refused(
      apply([{ id: chart, op: "configure", options: {} }], { contributions }),
    );

    assert.match(configure, /^ops\[0\] \(configure\): Pipeline is a workspace plugin's/u);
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
      {
        items: { [chart]: { hidden: true } },
        order: { "record.side": [chart, FIELDS, RELATED] },
      },
    );
  });

  test("a layer changes at most 100 sections", () => {
    const many = Array.from({ length: MAX_LAYOUT_SECTIONS + 1 }, (_, index) =>
      section(`bulk/s${index}`, { order: index, place: "record.side", title: `S${index}` }),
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

    assert.match(over, /at most 100 sections/u);
  });

  test("the result is normalized: no empty items or order lists", () => {
    const everyone = doc({ items: { [RELATED]: {} }, order: { "record.tabs": [] } });
    assert.deepEqual(
      applied(apply([{ id: FIELDS, op: "hide" }], { layers: { everyone, me: doc() } })),
      { items: { [FIELDS]: { hidden: true } }, order: {} },
    );
  });
});
