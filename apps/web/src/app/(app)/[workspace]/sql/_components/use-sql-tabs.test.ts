import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { SqlTabs, SqlTabsAction } from "./use-sql-tabs.ts";
import { FIRST_TABS, freshTabName, MAX_SQL_TABS, nextTabs, sqlTabsOf } from "./use-sql-tabs.ts";

const fold = (actions: readonly SqlTabsAction[], from: SqlTabs = FIRST_TABS) => {
  let state = from;

  for (const action of actions) {
    state = nextTabs(state, action);
  }

  return state;
};

const names = (state: SqlTabs) => state.tabs.map((tab) => tab.name);

const TYPED: SqlTabsAction = { change: { sql: "select 1" }, id: "first", kind: "change" };

describe("the console's tabs", () => {
  test("a new tab takes the next free name and becomes the active one", () => {
    const state = fold([
      TYPED,
      { id: "b", kind: "open", tab: {} },
      { id: "c", kind: "open", tab: {} },
    ]);

    assert.deepEqual(names(state), ["Query 1", "Query 2", "Query 3"]);
    assert.equal(state.active, "c");
    assert.equal(freshTabName(state.tabs.filter((tab) => tab.id !== "b")), "Query 2");
  });

  test("each tab keeps its own SQL, source and toggle", () => {
    const state = fold([
      TYPED,
      { id: "b", kind: "open", tab: { dataSource: "ops", sql: "select 2" } },
      { change: { transaction: true }, id: "b", kind: "change" },
    ]);

    assert.deepEqual(
      state.tabs.map(({ dataSource, sql, transaction }) => ({ dataSource, sql, transaction })),
      [
        { dataSource: null, sql: "select 1", transaction: false },
        { dataSource: "ops", sql: "select 2", transaction: true },
      ],
    );
  });

  test("opening text into a blank tab fills it; a saved query a tab holds is selected", () => {
    const filled = fold([
      { id: "b", kind: "open", tab: { name: "Accounts", savedQueryId: "q1", sql: "select 9" } },
    ]);

    assert.equal(filled.tabs.length, 1);
    assert.deepEqual(names(filled), ["Accounts"]);

    const again = fold(
      [
        { id: "c", kind: "open", tab: {} },
        { change: { sql: "select 3" }, id: "c", kind: "change" },
        { id: "d", kind: "open", tab: { name: "Accounts", savedQueryId: "q1", sql: "select 9" } },
      ],
      filled,
    );

    assert.equal(again.tabs.length, 2);
    assert.equal(again.active, "first");

    const edited = fold(
      [
        { change: { sql: "select 10" }, id: "first", kind: "change" },
        { id: "e", kind: "open", tab: { name: "Accounts", savedQueryId: "q1", sql: "select 9" } },
      ],
      filled,
    );

    assert.deepEqual(names(edited), ["Accounts", "Accounts"], "an edited one opens beside it");
  });

  test("closing selects its neighbour; the last leaves a blank tab; a restore puts it back", () => {
    const three = fold([
      TYPED,
      { id: "b", kind: "open", tab: {} },
      { id: "c", kind: "open", tab: {} },
    ]);

    const closed = nextTabs({ ...three, active: "b" }, { id: "b", kind: "close" });
    assert.deepEqual(names(closed), ["Query 1", "Query 3"]);
    assert.equal(closed.active, "c");

    const [, tab] = three.tabs;
    assert.ok(tab);
    const restored = nextTabs(closed, { index: 1, kind: "restore", tab });
    assert.deepEqual(names(restored), ["Query 1", "Query 2", "Query 3"]);
    assert.equal(restored.active, "b");

    const last = nextTabs(FIRST_TABS, { id: "first", kind: "close" });
    assert.equal(last.tabs.length, 1);
    assert.equal(last.tabs[0]?.sql, "");
    assert.notEqual(last.active, "first");
  });

  test("rename trims and refuses blank; move reorders within bounds", () => {
    const state = fold([TYPED, { id: "b", kind: "open", tab: {} }]);
    assert.deepEqual(names(nextTabs(state, { id: "b", kind: "rename", name: "  Pipeline  " })), [
      "Query 1",
      "Pipeline",
    ]);
    assert.equal(nextTabs(state, { id: "b", kind: "rename", name: "  " }), state);
    assert.deepEqual(names(nextTabs(state, { from: 1, kind: "move", to: 0 })), [
      "Query 2",
      "Query 1",
    ]);
    assert.equal(nextTabs(state, { from: 1, kind: "move", to: 5 }), state);
  });

  test("there are at most MAX_SQL_TABS", () => {
    const actions = Array.from(
      { length: MAX_SQL_TABS + 3 },
      (_, index) =>
        [
          {
            change: { sql: "select 1" },
            id: index === 0 ? "first" : `t${index - 1}`,
            kind: "change",
          },
          { id: `t${index}`, kind: "open", tab: {} },
        ] satisfies SqlTabsAction[],
    ).flat();

    assert.equal(fold(actions).tabs.length, MAX_SQL_TABS);
  });

  test("saving a typed query keeps both its link and its new name", () => {
    const tabs = sqlTabsOf("saving");

    const saved: readonly SqlTabsAction[] = [
      TYPED,
      { change: { savedQueryId: "q1" }, id: "first", kind: "change" },
      { id: "first", kind: "rename", name: "Revenue" },
    ];

    for (const action of saved) {
      tabs.update((state) => nextTabs(state, action));
    }

    assert.deepEqual(
      tabs.get().tabs.map(({ name, savedQueryId, sql }) => ({ name, savedQueryId, sql })),
      [{ name: "Revenue", savedQueryId: "q1", sql: "select 1" }],
    );
  });
});
