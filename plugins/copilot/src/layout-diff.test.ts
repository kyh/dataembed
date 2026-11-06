import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Layout, LayoutDoc } from "@repo/contract/layout/layout-schema";
import {
  ACTIVITY,
  DOCK,
  doc,
  FIELDS,
  NAV_SETTINGS,
  RECORD_SECTIONS,
  RELATED,
  SHELL_SECTIONS,
} from "@repo/contract/layout/layout.fixture";

import { describeLayoutChange } from "./layout-diff";

/** A stored layout as `layouts.get` answers it; only what the card reads matters. */
const stored = (
  surface: Layout["surface"],
  layers: { everyone?: LayoutDoc; me?: LayoutDoc } = {},
): Layout => ({
  contributions: surface === "shell" ? SHELL_SECTIONS : RECORD_SECTIONS,
  diagnostics: [],
  layers: {
    everyone: { customized: false, doc: layers.everyone ?? doc(), revision: 0 },
    me: { customized: false, doc: layers.me ?? doc(), revision: 0 },
  },
  object: surface === "record" ? { id: "object-1", labelPlural: "Deals", slug: "deals" } : null,
  offered: [],
  slots: [],
  surface,
});

describe("describeLayoutChange", () => {
  test("reads each op as a line, and each slot it changes as before → after", () => {
    const change = describeLayoutChange(
      {
        audience: "everyone",
        ops: [
          { id: RELATED, op: "hide" },
          { after: FIELDS, id: ACTIVITY, op: "move", slot: "record.aside" },
        ],
      },
      stored("record"),
    );
    assert.deepEqual(change, {
      audience: "everyone",
      lines: ["Hide Related records", "Move Activity to the sidebar, after Fields"],
      slots: [
        {
          after: ["Fields", "Activity"],
          before: ["Fields", "Related records"],
          slot: "record.aside",
          title: "Record sidebar",
        },
        { after: [], before: ["Activity"], slot: "record.tabs", title: "Record tabs" },
      ],
    });
  });

  test("compares placement only: options pass as given, so a configure changes no slot", () => {
    const change = describeLayoutChange(
      { audience: "me", ops: [{ id: FIELDS, op: "configure", options: { attributes: [42] } }] },
      stored("record"),
    );
    assert.deepEqual(change.lines, ["Configure Fields"]);
    assert.deepEqual(change.slots, []);
  });

  test("the person's own change shows the page as they see it, every layer applied", () => {
    const everyoneHidRelated = doc({ items: { [RELATED]: { hidden: true } } });
    const change = describeLayoutChange(
      { audience: "me", ops: [{ id: ACTIVITY, op: "hide" }] },
      stored("record", { everyone: everyoneHidRelated }),
    );
    assert.deepEqual(change.slots, [
      { after: [], before: ["Activity"], slot: "record.tabs", title: "Record tabs" },
    ]);
    // For everyone, the person's own layer is left out.
    const forEveryone = describeLayoutChange(
      { audience: "everyone", ops: [{ id: RELATED, op: "show" }] },
      stored("record", {
        everyone: everyoneHidRelated,
        me: doc({ items: { [FIELDS]: { hidden: true } } }),
      }),
    );
    assert.deepEqual(forEveryone.slots, [
      {
        after: ["Fields", "Related records"],
        before: ["Fields"],
        slot: "record.aside",
        title: "Record sidebar",
      },
    ]);
  });

  test("an exclusive slot shows its occupant: hiding the dock leaves the side panel empty", () => {
    const change = describeLayoutChange(
      {
        audience: "me",
        ops: [
          { id: DOCK, op: "hide" },
          { id: NAV_SETTINGS, op: "hide" },
        ],
      },
      stored("shell"),
    );
    assert.deepEqual(change.lines, ["Hide Copilot", "Hide Settings"]);
    assert.deepEqual(change.slots, [
      {
        after: ["Home", "Objects"],
        before: ["Home", "Objects", "Settings"],
        slot: "shell.sidebar",
        title: "Sidebar",
      },
      { after: [], before: ["Copilot"], slot: "shell.aside", title: "Side panel" },
    ]);
  });

  test("without the stored layout, or ops it refuses, only the lines are left", () => {
    const ops = [{ id: RELATED, op: "hide" as const }];
    assert.deepEqual(describeLayoutChange({ audience: "me", ops }, null), {
      audience: "me",
      lines: [`Hide ${RELATED}`],
      slots: null,
    });
    const refused = describeLayoutChange(
      { audience: "me", ops: [{ id: "core-record/missing", op: "hide" }] },
      stored("record"),
    );
    assert.deepEqual(refused, {
      audience: "me",
      lines: ["Hide core-record/missing"],
      slots: null,
    });
  });
});
