import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Layout, LayoutContributionInfo } from "@repo/contract/layout/layout-schema";
import { keepOptions } from "@repo/contract/layout/resolve-layout";

import type { DraftAction, LayoutDraft } from "./draft";
import { draftReducer, NEW_DRAFT, previewLayout, titleIn } from "./draft";

const section = (id: string, title: string, order: number): LayoutContributionInfo => ({
  default: { order, placed: true, slot: "home.main" },
  description: null,
  icon: "list",
  id,
  optionsSchema: null,
  plugin: { id: "core-home", name: "Home", tier: "core" },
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
    everyone: { customized: false, doc: { items: {}, order: {} }, revision: 0 },
    me: {
      customized: true,
      doc: { items: { [ACTIVITY]: { hidden: true } }, order: {} },
      revision: 2,
    },
  },
  object: null,
  offered: [],
  slots: [],
  surface: "home",
};

/** The draft after `actions`, from not editing. */
const run = (...actions: DraftAction[]) => {
  let draft: LayoutDraft | null = null;
  for (const action of actions) {
    draft = draftReducer(draft, action);
  }
  return draft;
};

const shownIn = (layout: Layout) =>
  layout.slots.flatMap((slot) => slot.sections.filter((s) => s.shown).map((s) => s.id));

const preview = (draft: LayoutDraft) => {
  const result = previewLayout(LAYOUT, draft, keepOptions);
  assert.ok(result.ok, result.ok ? "" : result.error);
  return result.layout;
};

describe("the layout draft", () => {
  test("starts for the viewer with no ops; ops add up and undo removes the last; stop ends it", () => {
    assert.equal(run({ op: { op: "reset" }, type: "op" }), null);
    const started = run({ type: "start" });
    assert.deepEqual(started, NEW_DRAFT);
    const edited = run(
      { type: "start" },
      { id: OBJECTS, type: "configure" },
      { op: { id: OBJECTS, op: "hide" }, type: "op" },
      { op: { before: OBJECTS, id: ACTIVITY, op: "move" }, type: "op" },
    );
    assert.equal(edited?.configuring, null);
    assert.equal(edited?.ops.length, 2);
    const undone = draftReducer(edited, { type: "undo" });
    assert.deepEqual(undone?.ops, [{ id: OBJECTS, op: "hide" }]);
    assert.equal(draftReducer(undone, { type: "stop" }), null);
  });

  test("switching the audience keeps the ops and points them at the other layer", () => {
    const mine = run({ type: "start" }, { op: { id: OBJECTS, op: "hide" }, type: "op" });
    const everyone = draftReducer(mine, { audience: "everyone", type: "audience" });
    assert.deepEqual(everyone?.ops, mine?.ops);
    assert.equal(everyone?.audience, "everyone");
    assert.ok(everyone);
    const previewed = preview(everyone);
    assert.deepEqual(previewed.layers.everyone.doc.items, { [OBJECTS]: { hidden: true } });
    assert.equal(previewed.layers.everyone.customized, true);
    // The viewer's layer is left as stored.
    assert.deepEqual(previewed.layers.me, LAYOUT.layers.me);
  });

  test("the Everyone preview leaves the viewer's own changes out; Just me applies them", () => {
    const draft = run({ type: "start" });
    assert.ok(draft);
    assert.deepEqual(shownIn(preview(draft)), [OBJECTS]);
    assert.deepEqual(shownIn(preview({ ...draft, audience: "everyone" })), [OBJECTS, ACTIVITY]);
  });

  test("an op that no longer applies is the preview's error", () => {
    const draft = run({ type: "start" }, { op: { id: "core-home/gone", op: "hide" }, type: "op" });
    assert.ok(draft);
    const result = previewLayout(LAYOUT, draft, keepOptions);
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.error, /isn't a section of the home page/u);
  });

  test("names a section by its title, or by its id once the layout no longer has it", () => {
    assert.equal(titleIn(LAYOUT)(ACTIVITY), "Recent activity");
    assert.equal(titleIn(LAYOUT)("core-home/gone"), "core-home/gone");
  });
});
