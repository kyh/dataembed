import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { LayoutContributionInfo, LayoutDoc, ResolvedSlot } from "./layout-schema";
import { EMPTY_LAYOUT_DOC } from "./layout-schema";
import {
  ACTIVITY,
  doc,
  DOCK,
  EVIDENCE,
  FIELDS,
  NAV_HOME,
  NAV_OBJECTS,
  NAV_SETTINGS,
  parseOptions,
  RECORD_SECTIONS,
  RELATED,
  section,
  SHELL_SECTIONS,
} from "./layout.fixture";
import type { ResolveLayoutInput } from "./resolve-layout";
import { byDefaultPlace, keepOptions, resolveLayout, UNPLACED_ORDER } from "./resolve-layout";

const resolve = (overrides: Partial<ResolveLayoutInput> = {}) =>
  resolveLayout({
    contributions: RECORD_SECTIONS,
    layers: { everyone: EMPTY_LAYOUT_DOC, me: EMPTY_LAYOUT_DOC },
    parseOptions,
    surface: "record",
    ...overrides,
  });

const layered = (everyone: LayoutDoc, me: LayoutDoc = EMPTY_LAYOUT_DOC) =>
  resolve({ layers: { everyone, me } });

const shell = (everyone: LayoutDoc) =>
  resolve({
    contributions: SHELL_SECTIONS,
    layers: { everyone, me: EMPTY_LAYOUT_DOC },
    surface: "shell",
  });

const slotOf = (slots: readonly ResolvedSlot[], id: string) => {
  const found = slots.find((slot) => slot.slot === id);
  assert.ok(found, id);
  return found;
};

const idsIn = (slots: readonly ResolvedSlot[], id: string) =>
  slotOf(slots, id).sections.map((resolved) => resolved.id);

const sectionIn = (slots: readonly ResolvedSlot[], id: string) => {
  const found = slots.flatMap((slot) => slot.sections).find((resolved) => resolved.id === id);
  assert.ok(found, id);
  return found;
};

describe("resolveLayout: defaults", () => {
  test("slots come in catalog order; sections by default order, then their plugin's rank", () => {
    const { offered, slots } = resolve({
      contributions: [
        ...RECORD_SECTIONS,
        section("zeta/notes", { order: 10, rank: 1, slot: "record.aside", title: "Notes" }),
      ],
    });
    assert.deepEqual(
      slots.map((slot) => slot.slot),
      ["record.aside", "record.tabs"],
    );
    // Notes ties Fields at order 10 and wins on rank; unplaced sections aren't listed.
    assert.deepEqual(idsIn(slots, "record.aside"), ["zeta/notes", FIELDS, RELATED]);
    assert.deepEqual(idsIn(slots, "record.tabs"), [ACTIVITY]);
    assert.deepEqual(offered, [EVIDENCE]);
    assert.equal(slotOf(slots, "record.aside").occupant, null);
  });

  test("an exclusive slot's occupant is its first shown section; hiding it leaves none", () => {
    assert.equal(slotOf(shell(EMPTY_LAYOUT_DOC).slots, "shell.aside").occupant, DOCK);
    const hidden = shell(doc({ items: { [DOCK]: { hidden: true } } }));
    assert.equal(slotOf(hidden.slots, "shell.aside").occupant, null);
    assert.deepEqual(idsIn(hidden.slots, "shell.aside"), [DOCK]);
    assert.deepEqual(idsIn(hidden.slots, "shell.sidebar"), [NAV_HOME, NAV_OBJECTS, NAV_SETTINGS]);
  });

  test("byDefaultPlace is the resolver's order: declared order, unplaced at 100, then rank", () => {
    const early = section("a/early", { order: 10, rank: 5, slot: "shell.aside", title: "Early" });
    const unplaced = section("b/unplaced", {
      order: null,
      rank: 0,
      slot: "shell.aside",
      title: "B",
    });
    const tied = section("c/tied", {
      order: UNPLACED_ORDER,
      rank: 1,
      slot: "shell.aside",
      title: "C",
    });
    const late = section("d/late", { order: 101, rank: 0, slot: "shell.aside", title: "Late" });
    assert.deepEqual(
      [late, tied, unplaced, early].toSorted(byDefaultPlace).map(({ id }) => id),
      [early.id, unplaced.id, tied.id, late.id],
    );
    // The side panel's first candidate by this order is the occupant the resolver gives it.
    const contributions = [...SHELL_SECTIONS, early];
    const [first] = contributions
      .filter((contribution) => contribution.default.slot === "shell.aside")
      .toSorted(byDefaultPlace);
    const { slots } = resolve({ contributions, surface: "shell" });
    assert.equal(slotOf(slots, "shell.aside").occupant, early.id);
    assert.equal(first?.id, early.id);
  });
});

describe("resolveLayout: layers", () => {
  test("everyone applies, then me; through: everyone leaves me out", () => {
    const everyone = doc({ items: { [RELATED]: { hidden: true } } });
    const me = doc({ items: { [RELATED]: { hidden: false } } });
    const both = layered(everyone, me);
    assert.equal(sectionIn(both.slots, RELATED).shown, true);
    assert.equal(sectionIn(both.slots, RELATED).setBy, "me");
    const preview = resolve({ layers: { everyone, me }, through: "everyone" });
    assert.equal(sectionIn(preview.slots, RELATED).shown, false);
    assert.equal(sectionIn(preview.slots, RELATED).hiddenBy, "everyone");
    assert.equal(sectionIn(preview.slots, RELATED).setBy, "everyone");
  });

  test("a hidden section is listed, not shown; showing an offered one places it", () => {
    const { offered, slots } = layered(
      doc({ items: { [EVIDENCE]: { hidden: false }, [FIELDS]: { hidden: true } } }),
    );
    assert.equal(sectionIn(slots, FIELDS).shown, false);
    assert.equal(sectionIn(slots, FIELDS).hiddenBy, "everyone");
    assert.deepEqual(idsIn(slots, "record.tabs"), [ACTIVITY, EVIDENCE]);
    assert.equal(sectionIn(slots, EVIDENCE).shown, true);
    assert.deepEqual(offered, []);
  });

  test("a slot move goes to the end of the slot; a pinned order puts its ids first", () => {
    const moved = layered(doc({ items: { [ACTIVITY]: { slot: "record.aside" } } }));
    assert.deepEqual(idsIn(moved.slots, "record.aside"), [FIELDS, RELATED, ACTIVITY]);
    assert.deepEqual(idsIn(moved.slots, "record.tabs"), []);
    // A contribution the pinned order doesn't name (a later plugin's) follows it.
    const pinned = resolve({
      contributions: [
        ...RECORD_SECTIONS,
        section("zeta/notes", { order: 5, slot: "record.aside", title: "Notes" }),
      ],
      layers: { everyone: doc({ order: { "record.aside": [RELATED, FIELDS] } }), me: doc() },
    });
    assert.deepEqual(idsIn(pinned.slots, "record.aside"), [RELATED, FIELDS, "zeta/notes"]);
    assert.equal(sectionIn(pinned.slots, RELATED).setBy, "everyone");
    assert.equal(sectionIn(pinned.slots, "zeta/notes").setBy, "default");
  });

  test("setBy, hiddenBy and optionsFrom name the layer each comes from", () => {
    const { slots } = layered(
      doc({
        items: { [FIELDS]: { options: { attributes: ["a1"] } }, [RELATED]: { hidden: true } },
      }),
      doc({ items: { [FIELDS]: { options: { attributes: ["a2"] } } } }),
    );
    const fields = sectionIn(slots, FIELDS);
    assert.deepEqual(fields.options, { attributes: ["a2"] });
    assert.equal(fields.optionsFrom, "me");
    assert.equal(fields.setBy, "me");
    assert.equal(fields.hiddenBy, null);
    const related = sectionIn(slots, RELATED);
    assert.equal(related.hiddenBy, "everyone");
    assert.equal(related.optionsFrom, "default");
    assert.equal(sectionIn(slots, ACTIVITY).setBy, "default");
    assert.deepEqual(sectionIn(slots, ACTIVITY).options, {});
  });
});

describe("resolveLayout: diagnostics", () => {
  test("an unknown section is kept and skipped", () => {
    const { diagnostics, slots } = layered(
      doc({
        items: { "gone/panel": { hidden: false } },
        order: { "record.aside": ["gone/panel"] },
      }),
    );
    assert.deepEqual(
      diagnostics.map(({ code, id, layer }) => ({ code, id, layer })),
      [{ code: "UNKNOWN_SECTION", id: "gone/panel", layer: "everyone" }],
    );
    assert.deepEqual(idsIn(slots, "record.aside"), [FIELDS, RELATED]);
  });

  test("a section whose plugin is off or that doesn't apply is reported only when a layer names it", () => {
    const contributions: LayoutContributionInfo[] = [
      ...RECORD_SECTIONS.filter((contribution) => contribution.id !== EVIDENCE),
      section(EVIDENCE, {
        order: null,
        slot: "record.tabs",
        state: "not_applicable",
        title: "AI evidence",
      }),
      section("kanban/summary", {
        order: 30,
        slot: "record.aside",
        state: "plugin_off",
        title: "Summary",
      }),
    ];
    const untouched = resolve({ contributions });
    assert.deepEqual(untouched.diagnostics, []);
    // Placed but its plugin off: listed, not shown; a not-applicable one isn't offered.
    assert.equal(sectionIn(untouched.slots, "kanban/summary").shown, false);
    assert.deepEqual(untouched.offered, []);
    const named = resolve({
      contributions,
      layers: {
        everyone: doc({
          items: { [EVIDENCE]: { hidden: false }, "kanban/summary": { hidden: false } },
        }),
        me: doc(),
      },
    });
    assert.deepEqual(named.diagnostics.map(({ code, id }) => [code, id]).toSorted(), [
      ["NOT_APPLICABLE", EVIDENCE],
      ["PLUGIN_OFF", "kanban/summary"],
    ]);
    assert.equal(sectionIn(named.slots, EVIDENCE).shown, false);
    assert.equal(sectionIn(named.slots, EVIDENCE).state, "not_applicable");
  });

  test("a stored slot that isn't an additive slot of the surface is ignored", () => {
    const { diagnostics, slots } = layered(
      doc({ items: { [RELATED]: { slot: "shell.sidebar" } } }),
    );
    assert.deepEqual(
      diagnostics.map(({ code, id }) => [code, id]),
      [["WRONG_SLOT", RELATED]],
    );
    assert.deepEqual(idsIn(slots, "record.aside"), [FIELDS, RELATED]);
    // The side panel holds one section: its section can't move to the sidebar.
    const dock = shell(doc({ items: { [DOCK]: { slot: "shell.sidebar" } } }));
    assert.deepEqual(
      dock.diagnostics.map(({ code }) => code),
      ["WRONG_SLOT"],
    );
    assert.equal(slotOf(dock.slots, "shell.aside").occupant, DOCK);
  });

  test("options that fail their schema fall back to the layer below's", () => {
    const { diagnostics, slots } = layered(
      doc({ items: { [FIELDS]: { options: { attributes: ["a1"] } } } }),
      doc({ items: { [FIELDS]: { options: { attributes: "not a list" } } } }),
    );
    assert.deepEqual(
      diagnostics.map(({ code, layer }) => [code, layer]),
      [["OPTIONS_INVALID", "me"]],
    );
    assert.deepEqual(sectionIn(slots, FIELDS).options, { attributes: ["a1"] });
    assert.equal(sectionIn(slots, FIELDS).optionsFrom, "everyone");
  });

  test("keepOptions passes options through as given", () => {
    assert.deepEqual(keepOptions(FIELDS, { anything: 1 }), { ok: true, options: { anything: 1 } });
    assert.deepEqual(keepOptions(FIELDS), { ok: true, options: {} });
    const { slots } = resolve({
      layers: { everyone: doc({ items: { [FIELDS]: { options: { odd: true } } } }), me: doc() },
      parseOptions: keepOptions,
    });
    assert.deepEqual(sectionIn(slots, FIELDS).options, { odd: true });
  });
});
