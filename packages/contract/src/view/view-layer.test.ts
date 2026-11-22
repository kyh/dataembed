import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Layers, LayerValues } from "../layer/layer-schema";
import { resolveEntries, withEveryone, withMine } from "../layer/layers";
import type { LayeredView } from "./view-layer";
import { columnPath, optionsPath, viewValuesOf, viewOf } from "./view-layer";
import { emptyViewConfig } from "./view-schema";

const NAME = "00000000-0000-4000-8000-000000000001";
const STAGE = "00000000-0000-4000-8000-000000000002";
const OWNER = "00000000-0000-4000-8000-000000000003";
const UNLISTED = "00000000-0000-4000-8000-000000000004";

const BOARD: LayeredView = {
  config: {
    columns: [
      { attributeId: STAGE, hidden: false, pinned: "left", width: 180 },
      { attributeId: NAME, hidden: false },
      { attributeId: OWNER, hidden: true },
    ],
    filter: {
      conditions: [{ attributeId: STAGE, operator: "inArray", value: ["won", "lost"] }],
      join: "or",
    },
    options: {
      "kanban/board": { groupBy: STAGE, hiddenGroups: ["lost"], hideEmptyGroups: true },
      "timeline/gantt": { start: NAME },
    },
    rowHeight: "tall",
    sorts: [{ attributeId: NAME, direction: "desc" }],
  },
  type: "kanban/board",
};

describe("view layer values", () => {
  test("a view round-trips through its values", () => {
    assert.deepEqual(viewOf(viewValuesOf(BOARD)), BOARD);
  });

  test("no values: the table with nothing set", () => {
    assert.deepEqual(viewOf({}), { config: emptyViewConfig(), type: "table" });
  });

  test("only the parts named become values, each column's props in full", () => {
    assert.deepEqual(
      viewValuesOf({
        config: { columns: [{ attributeId: NAME, hidden: false }], rowHeight: "short" },
      }),
      {
        [columnPath(NAME)]: { hidden: false },
        columnOrder: [NAME],
        rowHeight: "short",
      },
    );
    assert.deepEqual(
      viewValuesOf({ config: { options: { "kanban/board": { groupBy: STAGE } } } }),
      {
        [optionsPath("kanban/board")]: { groupBy: STAGE },
      },
    );
    assert.deepEqual(viewValuesOf({}), {});
  });

  test("a stored part that no longer parses reads as the empty view's, the others kept", () => {
    const values: LayerValues = {
      ...viewValuesOf(BOARD),
      [optionsPath("Not A Type")]: { x: 1 },
      filter: { conditions: "all", join: "or" },
      rowHeight: "huge",
      type: "Kanban Board",
    };

    const { config, type } = viewOf(values);
    assert.equal(type, "table");
    assert.deepEqual(config.filter, emptyViewConfig().filter);
    assert.equal(config.rowHeight, "short");
    assert.deepEqual(config.sorts, BOARD.config.sorts);
    assert.deepEqual(config.options, BOARD.config.options);
  });

  test("a column whose props no longer parse shows, visible, where its order puts it", () => {
    const values = { ...viewValuesOf(BOARD), [columnPath(STAGE)]: { width: 5 } };
    assert.deepEqual(viewOf(values).config.columns[0], { attributeId: STAGE, hidden: false });
  });

  test("a Just-me column change resolves over Everyone's order", () => {
    const everyone = withEveryone({}, { set: viewValuesOf(BOARD) });

    const layers: Layers = {
      everyone,
      me: withMine(
        { everyone, me: {} },
        { set: { [columnPath(NAME)]: { hidden: false, width: 320 } } },
      ),
    };

    const resolved = resolveEntries(layers);
    assert.deepEqual(resolved.mine, [columnPath(NAME)]);
    assert.deepEqual(viewOf(resolved.values).config.columns, [
      BOARD.config.columns[0],
      { attributeId: NAME, hidden: false, width: 320 },
      BOARD.config.columns[2],
    ]);
    assert.deepEqual(viewOf(resolveEntries({ everyone, me: {} }).values), BOARD);
  });

  test("columns with props but not in the order follow the listed ones, by id, unless default", () => {
    const values: LayerValues = {
      [columnPath(OWNER)]: { hidden: true },
      [columnPath(NAME)]: { hidden: false, width: 90 },
      [columnPath(UNLISTED)]: { hidden: false },
      columnOrder: [STAGE],
    };

    assert.deepEqual(viewOf(values).config.columns, [
      { attributeId: STAGE, hidden: false },
      { attributeId: NAME, hidden: false, width: 90 },
      { attributeId: OWNER, hidden: true },
    ]);
  });
});
