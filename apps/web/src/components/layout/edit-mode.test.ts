import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Layout, LayoutContributionInfo } from "@repo/contract/layout/layout-schema";
import { keepOptions } from "@repo/contract/layout/resolve-layout";

import type { EditMode, EditModeAction } from "./edit-mode";
import { editModeReducer, NEW_EDIT_MODE, previewLayout, titleIn } from "./edit-mode";

const section = (id: string, title: string, order: number): LayoutContributionInfo => ({
  default: { order, placed: true, slot: "home.main" },
  description: null,
  icon: "list",
  id,
  optionsSchema: null,
  plugin: { id: "core-home", name: "Home", origin: "bundled", tier: "core" },
  rank: 3,
  state: "available",
  title,
});

const OBJECTS = "core-home/objects";
const ACTIVITY = "core-home/activity";

/** Home with two sections; everyone hid nothing, the viewer hid Activity. */
const LAYOUT: Layout = {
  contributions: [section(OBJECTS, "Objects", 10), section(ACTIVITY, "Recent activity", 30)],
  diagnostics: [],
  layers: {
    everyone: { customized: false, doc: { items: {}, order: {} } },
    me: { customized: true, doc: { items: { [ACTIVITY]: { hidden: true } }, order: {} } },
  },
  object: null,
  offered: [],
  slots: [],
  surface: "home",
};

/** Edit mode after `actions`, from not editing. */
const run = (...actions: EditModeAction[]) => {
  let editing: EditMode | null = null;
  for (const action of actions) {
    editing = editModeReducer(editing, action);
  }
  return editing;
};

const shownIn = (layout: Layout) =>
  layout.slots.flatMap((slot) => slot.sections.filter((s) => s.shown).map((s) => s.id));

describe("the layout's edit mode", () => {
  test("starts with no sheet open; a change closes one; stop ends it; nothing happens outside it", () => {
    assert.equal(run({ op: { op: "reset" }, type: "op" }), null);
    assert.deepEqual(run({ type: "start" }), NEW_EDIT_MODE);
    const configuring = run({ type: "start" }, { id: OBJECTS, type: "configure" });
    assert.equal(configuring?.configuring, OBJECTS);
    const changed = editModeReducer(configuring, { op: { id: OBJECTS, op: "hide" }, type: "op" });
    assert.equal(changed?.configuring, null);
    assert.equal(editModeReducer(changed, { type: "stop" }), null);
  });

  test("changes on their way apply to the viewer's own layer, over everyone's", () => {
    const result = previewLayout(LAYOUT, [{ id: OBJECTS, op: "hide" }], keepOptions);
    assert.ok(result.ok, result.ok ? "" : result.error);
    assert.deepEqual(result.layout.layers.me.doc.items, {
      [ACTIVITY]: { hidden: true },
      [OBJECTS]: { hidden: true },
    });
    assert.deepEqual(result.layout.layers.everyone, LAYOUT.layers.everyone);
    assert.deepEqual(shownIn(result.layout), []);
    const reset = previewLayout(LAYOUT, [{ op: "reset" }], keepOptions);
    assert.ok(reset.ok);
    assert.equal(reset.layout.layers.me.customized, false);
    assert.deepEqual(shownIn(reset.layout), [OBJECTS, ACTIVITY]);
  });

  test("with nothing on its way, the layout is as stored", () => {
    assert.deepEqual(previewLayout(LAYOUT, [], keepOptions), { layout: LAYOUT, ok: true });
  });

  test("an op that no longer applies is the preview's error", () => {
    const result = previewLayout(LAYOUT, [{ id: "core-home/gone", op: "hide" }], keepOptions);
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.error, /isn't a section of the home page/u);
  });

  test("names a section by its title, or by its id once the layout no longer has it", () => {
    assert.equal(titleIn(LAYOUT)(ACTIVITY), "Recent activity");
    assert.equal(titleIn(LAYOUT)("core-home/gone"), "core-home/gone");
  });
});
