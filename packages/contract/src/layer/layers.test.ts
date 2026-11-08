import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { JsonObject, JsonValue } from "../crm/value-schema";
import type { LayerFields, Layers } from "./layer-schema";
import {
  LAYER_TARGET_KINDS,
  layerFieldsSchema,
  layerTargetSchema,
  MAX_LAYER_PATHS,
} from "./layer-schema";
import {
  canonicalJson,
  changedPaths,
  keyedPath,
  keyOf,
  layerDelta,
  layerInfoOf,
  liveMine,
  promote,
  resolveFields,
  undoPatch,
  withEveryone,
  withMine,
} from "./layers";

/** An object with its keys in the order given: the linter sorts an object literal's. */
const inOrder = (...entries: [string, JsonValue][]): JsonObject => Object.fromEntries(entries);

const parses = (fields: JsonObject) => layerFieldsSchema.safeParse(fields).success;

const columnsMany = (count: number): JsonObject =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`column:${index}`, { value: 1 }]),
  );

const SORT_NAME = [{ attributeId: "name", direction: "asc" }];
const SORT_STAGE = [{ attributeId: "stage", direction: "desc" }];

/** Everyone sorts by name with tall rows; I sort by stage over it. */
const layers = (): Layers => ({
  everyone: { rowHeight: { value: "tall" }, sorts: { value: SORT_NAME } },
  me: { sorts: { base: SORT_NAME, value: SORT_STAGE } },
});

describe("canonicalJson", () => {
  test("is the same for objects that differ only in key order, at any depth", () => {
    assert.equal(
      canonicalJson(
        inOrder(["b", inOrder(["d", null], ["c", true])], ["a", [inOrder(["y", 1], ["x", 2])]]),
      ),
      canonicalJson(
        inOrder(["a", [inOrder(["x", 2], ["y", 1])]], ["b", inOrder(["c", true], ["d", null])]),
      ),
    );
    assert.equal(canonicalJson(inOrder(["b", 1], ["a", 2])), '{"a":2,"b":1}');
  });

  test("keeps array order, and orders keys by code unit", () => {
    assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
    assert.equal(
      canonicalJson(inOrder(["b", 1], ["a", 1], ["B", 1], ["\u0000a", 1])),
      '{"\\u0000a":1,"B":1,"a":1,"b":1}',
    );
  });
});

describe("resolveFields", () => {
  test("Just-me values win over Everyone's, and only they are mine", () => {
    assert.deepEqual(resolveFields(layers()), {
      fields: { rowHeight: "tall", sorts: SORT_STAGE },
      mine: ["sorts"],
    });
  });

  test("a deliberate Everyone change wins over a click made before it", () => {
    const sorts = [...SORT_STAGE, ...SORT_NAME];
    const edited: Layers = {
      ...layers(),
      everyone: withEveryone(layers().everyone, { set: { sorts } }),
    };
    assert.deepEqual(liveMine(edited), {});
    assert.deepEqual(resolveFields(edited), { fields: { rowHeight: "tall", sorts }, mine: [] });
  });

  test("an entry set over nothing stays live until Everyone sets the path, null included", () => {
    const mine: Layers = { everyone: {}, me: { filter: { value: { conditions: [] } } } };
    assert.deepEqual(resolveFields(mine).mine, ["filter"]);
    const nulled: Layers = { ...mine, everyone: { filter: { value: null } } };
    assert.deepEqual(resolveFields(nulled).mine, []);
  });

  test("Everyone's key order doesn't make an entry stale", () => {
    const reordered: Layers = {
      everyone: { columnOrder: { value: inOrder(["a", 1], ["b", 2]) } },
      me: { columnOrder: { base: inOrder(["b", 2], ["a", 1]), value: { a: 2 } } },
    };
    assert.deepEqual(resolveFields(reordered).mine, ["columnOrder"]);
  });

  test("layer info: whether Everyone sets anything, and the live paths that are mine", () => {
    assert.deepEqual(layerInfoOf(layers()), { customized: true, mine: ["sorts"] });
    assert.deepEqual(layerInfoOf({ everyone: {}, me: {} }), { customized: false, mine: [] });
  });
});

describe("withMine", () => {
  test("records the Everyone value it is set over, and none over an unset path", () => {
    assert.deepEqual(withMine(layers(), { set: { filter: { join: "or" }, rowHeight: "short" } }), {
      filter: { value: { join: "or" } },
      rowHeight: { base: "tall", value: "short" },
      sorts: { base: SORT_NAME, value: SORT_STAGE },
    });
  });

  test("a value equal to Everyone's inherits instead, and a reset removes the path", () => {
    assert.deepEqual(withMine(layers(), { set: { sorts: SORT_NAME } }), {});
    assert.deepEqual(withMine(layers(), { reset: ["sorts"] }), {});
  });

  test("set wins over reset for the same path", () => {
    assert.deepEqual(withMine(layers(), { reset: ["rowHeight"], set: { rowHeight: "short" } }), {
      rowHeight: { base: "tall", value: "short" },
      sorts: { base: SORT_NAME, value: SORT_STAGE },
    });
  });

  test("prunes stale entries on the next write", () => {
    const stale: Layers = { ...layers(), everyone: { sorts: { value: [] } } };
    assert.deepEqual(withMine(stale, { set: { rowHeight: "short" } }), {
      rowHeight: { value: "short" },
    });
  });

  test("a path named like an Object.prototype member is just a path", () => {
    assert.deepEqual(withMine({ everyone: {}, me: {} }, { set: { constructor: 1 } }), {
      constructor: { value: 1 },
    });
  });
});

describe("withEveryone", () => {
  test("sets values without a base and resets paths", () => {
    assert.deepEqual(
      withEveryone(layers().everyone, { reset: ["rowHeight"], set: { type: "kanban/board" } }),
      { sorts: { value: SORT_NAME }, type: { value: "kanban/board" } },
    );
  });
});

describe("promote", () => {
  const mixed: Layers = {
    everyone: { rowHeight: { value: "tall" }, sorts: { value: SORT_NAME } },
    me: {
      filter: { base: { join: "and" }, value: { join: "or" } },
      rowHeight: { base: "tall", value: "short" },
      sorts: { base: SORT_NAME, value: SORT_STAGE },
    },
  };

  test("all live Just-me values become Everyone's and leave Just-me; stale ones go", () => {
    assert.deepEqual(promote(mixed), {
      everyone: { rowHeight: { value: "short" }, sorts: { value: SORT_STAGE } },
      me: {},
    });
  });

  test("by path: the rest stay mine, with their base", () => {
    assert.deepEqual(promote(mixed, ["sorts", "type"]), {
      everyone: { rowHeight: { value: "tall" }, sorts: { value: SORT_STAGE } },
      me: { rowHeight: { base: "tall", value: "short" } },
    });
  });

  test("what it promoted resolves the same for everyone, the promoter included", () => {
    const promoted = promote(mixed, ["sorts"]);
    assert.deepEqual(resolveFields(promoted).fields, resolveFields(mixed).fields);
    assert.deepEqual(resolveFields({ everyone: promoted.everyone, me: {} }).fields, {
      rowHeight: "tall",
      sorts: SORT_STAGE,
    });
  });
});

describe("deltas and undo", () => {
  const before: LayerFields = { rowHeight: { value: "tall" }, sorts: { value: SORT_NAME } };
  const after = withEveryone(before, {
    reset: ["rowHeight"],
    set: { sorts: SORT_STAGE, type: "kanban/board" },
  });

  test("changedPaths and layerDelta name only what changed, key order aside", () => {
    assert.deepEqual(changedPaths(before, after), ["rowHeight", "sorts", "type"]);
    assert.deepEqual(
      changedPaths(
        { a: { value: inOrder(["x", 1], ["y", 2]) } },
        { a: { value: inOrder(["y", 2], ["x", 1]) } },
      ),
      [],
    );
    assert.deepEqual(changedPaths({ a: { value: 1 } }, { a: { base: 0, value: 1 } }), ["a"]);
    const filter = { value: { join: "and" } };
    assert.deepEqual(layerDelta({ ...before, filter }, { ...after, filter }), {
      after: { sorts: { value: SORT_STAGE }, type: { value: "kanban/board" } },
      before: { rowHeight: { value: "tall" }, sorts: { value: SORT_NAME } },
    });
  });

  test("undo restores each changed path, removing what the write added", () => {
    const filter = { value: { join: "or" } };
    assert.deepEqual(undoPatch(layerDelta(before, after), { ...after, filter }), {
      fields: { ...before, filter },
      skipped: [],
    });
  });

  test("undo leaves a path changed since as it is now", () => {
    const current = withEveryone(after, { set: { sorts: [] } });
    assert.deepEqual(undoPatch(layerDelta(before, after), current), {
      fields: { rowHeight: { value: "tall" }, sorts: { value: [] } },
      skipped: ["sorts"],
    });
  });
});

describe("layer schemas", () => {
  test("keyed paths", () => {
    assert.equal(keyedPath("column", "a1"), "column:a1");
    assert.equal(keyOf("section:core-record/fields", "section"), "core-record/fields");
    assert.equal(keyOf("sections:x", "section"), null);
    assert.equal(keyOf("sorts", "sorts"), null);
  });

  test("fields take named or keyed paths and strict entries, up to the cap", () => {
    assert.equal(
      parses({ "column:00000000-0000-4000-8000-000000000001": { value: { hidden: true } } }),
      true,
    );
    assert.equal(parses({ "order:record.tabs": { value: ["core-record/activity"] } }), true);
    assert.equal(parses({ sorts: { base: [], value: [] } }), true);
    assert.equal(parses({ Sorts: { value: [] } }), false);
    assert.equal(parses({ "column:": { value: 1 } }), false);
    assert.equal(parses({ sorts: { value: [], when: 1 } }), false);
    assert.equal(parses({ sorts: {} }), false);
    assert.equal(parses(columnsMany(MAX_LAYER_PATHS)), true);
    assert.equal(parses(columnsMany(MAX_LAYER_PATHS + 1)), false);
  });

  test("targets: a view by id, the shell and home, a record page by its object, a workspace plugin", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    assert.equal(layerTargetSchema.safeParse({ kind: "view", viewId: id }).success, true);
    assert.equal(layerTargetSchema.safeParse({ kind: "home" }).success, true);
    assert.equal(layerTargetSchema.safeParse({ kind: "record", objectId: id }).success, true);
    assert.equal(
      layerTargetSchema.safeParse({ kind: "plugin", pluginId: "ws-deal-desk" }).success,
      true,
    );
    assert.equal(layerTargetSchema.safeParse({ kind: "record" }).success, false);
    assert.equal(layerTargetSchema.safeParse({ kind: "shell", objectId: id }).success, false);
    for (const pluginId of ["deal-desk", "ws-Deal-Desk", `ws-${"a".repeat(58)}`]) {
      assert.equal(
        layerTargetSchema.safeParse({ kind: "plugin", pluginId }).success,
        false,
        pluginId,
      );
    }
    assert.deepEqual(
      layerTargetSchema.options.map((option) => option.shape.kind.value),
      [...LAYER_TARGET_KINDS],
    );
  });
});
