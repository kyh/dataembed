import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ResolvedSection, ResolvedSlot } from "@repo/contract/layout/layout-schema";
import { SLOT_IDS } from "@repo/contract/plugin/slots";

import { editLayoutOf, shownSectionIds } from "./slot";

const section = (id: string, shown: boolean): ResolvedSection => ({
  hiddenBy: shown ? null : "me",
  icon: "list",
  id,
  options: {},
  optionsFrom: "default",
  pluginId: id.split("/")[0] ?? "",
  setBy: "default",
  shown,
  state: "available",
  title: id,
});

describe("a slot in edit mode", () => {
  test("lays the record page's tabs out as a row of chips that move left and right", () => {
    // Their menu moves them left and right, so a drag and the arrow keys do too.
    assert.equal(editLayoutOf("record.tabs").orientation, "horizontal");
    assert.doesNotMatch(editLayoutOf("record.tabs").className, /flex-col/u);
  });

  test("lays every other slot out as a column that moves up and down", () => {
    const columns = SLOT_IDS.filter((slot) => slot !== "record.tabs");
    assert.ok(columns.length > 0);
    for (const slot of columns) {
      assert.deepEqual(
        editLayoutOf(slot),
        { className: "flex flex-col gap-2", orientation: "vertical" },
        slot,
      );
    }
  });
});

describe("the sections a layout shows", () => {
  test("lists the shown ones in page order, slot by slot, and leaves out the hidden", () => {
    const slots: ResolvedSlot[] = [
      {
        occupant: null,
        sections: [section("core-record/fields", true), section("core-record/related", false)],
        slot: "record.aside",
      },
      { occupant: null, sections: [section("core-record/activity", true)], slot: "record.tabs" },
    ];
    assert.deepEqual(shownSectionIds({ slots }), ["core-record/fields", "core-record/activity"]);
  });
});
