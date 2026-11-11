import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { EditEvent, EditFacts, EditMode } from "./edit-mode";
import { editModeOf, editModeStep, ownsEditMode } from "./edit-mode";

const VIEWING: EditMode = { blocked: null, kind: "viewing" };
const EDITING: EditMode = { kind: "editing" };

/** Every legal set of facts, with the edit mode it is. */
const MODES: readonly [EditFacts, EditMode][] = [
  [{ holder: "none", on: false, wide: true }, VIEWING],
  [
    { holder: "none", on: false, wide: false },
    { blocked: "narrow", kind: "viewing" },
  ],
  [
    { holder: "other", on: false, wide: true },
    { blocked: "elsewhere", kind: "viewing" },
  ],
  [
    { holder: "other", on: false, wide: false },
    { blocked: "elsewhere", kind: "viewing" },
  ],
  [{ holder: "me", on: true, wide: true }, EDITING],
  [{ holder: "none", on: true, wide: true }, EDITING],
  [
    { holder: "me", on: true, wide: false },
    { kind: "paused", reason: "narrow" },
  ],
  [
    { holder: "none", on: true, wide: false },
    { kind: "paused", reason: "narrow" },
  ],
  [
    { holder: "other", on: true, wide: true },
    { kind: "paused", reason: "elsewhere" },
  ],
  [
    { holder: "other", on: true, wide: false },
    { kind: "paused", reason: "elsewhere" },
  ],
];

const HOLDING: EditFacts = { holder: "me", on: true, wide: true };
const WAITING: EditFacts = { holder: "other", on: true, wide: true };

/** The facts after `event`, which must be allowed. */
const after = (facts: EditFacts, event: EditEvent) => {
  const step = editModeStep(facts, event);
  assert.ok(step.ok, `${event} from ${JSON.stringify(facts)}`);
  return step.next;
};

describe("a layout's edit mode", () => {
  test("is viewing, editing or paused; another layout's edit mode blocks before a narrow screen", () => {
    for (const [facts, mode] of MODES) {
      assert.deepEqual(editModeOf(facts), mode, JSON.stringify(facts));
    }
  });

  test("starts unless blocked, and starting while editing changes nothing", () => {
    assert.deepEqual(
      editModeOf(after({ holder: "none", on: false, wide: true }, "start")),
      EDITING,
    );
    assert.deepEqual(editModeStep({ holder: "other", on: false, wide: true }, "start"), {
      ok: false,
      refusal: "elsewhere",
    });
    assert.deepEqual(editModeStep({ holder: "none", on: false, wide: false }, "start"), {
      ok: false,
      refusal: "narrow",
    });
    assert.deepEqual(after(HOLDING, "start"), HOLDING);
  });

  test("stops from anywhere, leaving another layout's claim to it", () => {
    for (const [facts] of MODES) {
      assert.equal(after(facts, "stop").on, false);
    }
    assert.deepEqual(editModeOf(after(HOLDING, "stop")), VIEWING);
    const stopped = after(WAITING, "stop");
    assert.equal(stopped.holder, "other");
    assert.deepEqual(editModeOf(stopped), { blocked: "elsewhere", kind: "viewing" });
  });

  test("writes only while holding edit mode on a wide screen", () => {
    assert.deepEqual(after(HOLDING, "write"), HOLDING);
    assert.deepEqual(
      editModeStep({ holder: "none", on: true, wide: true }, "write"),
      { ok: false, refusal: "not_editing" },
      "started without the claim, as right after Done in the same event",
    );
    assert.deepEqual(editModeStep(WAITING, "write"), { ok: false, refusal: "elsewhere" });
    assert.deepEqual(editModeStep({ holder: "me", on: true, wide: false }, "write"), {
      ok: false,
      refusal: "narrow",
    });
  });

  test("writes nothing outside editing", () => {
    for (const [facts, mode] of MODES) {
      if (editModeStep(facts, "write").ok) {
        assert.equal(mode.kind, "editing", JSON.stringify(facts));
      }
    }
  });

  test("is owned, with Escape, while editing or paused by a narrow screen", () => {
    assert.equal(ownsEditMode(EDITING), true);
    assert.equal(ownsEditMode({ kind: "paused", reason: "narrow" }), true);
    assert.equal(ownsEditMode({ kind: "paused", reason: "elsewhere" }), false);
    assert.equal(ownsEditMode(VIEWING), false);
    assert.equal(ownsEditMode({ blocked: "elsewhere", kind: "viewing" }), false);
  });
});
