import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { LayoutContributionSummary, LayoutDoc, ResolvedPlace } from "./layout-schema.ts";
import { EMPTY_LAYOUT_DOC } from "./layout-schema.ts";
import {
  ACTIVITY,
  doc,
  DOCK,
  FIELDS,
  keepOptions,
  NAV_HOME,
  NAV_OBJECTS,
  NAV_SETTINGS,
  NOTES,
  parseOptions,
  RECORD_SECTIONS,
  RELATED,
  section,
  SHELL_SECTIONS,
} from "./layout.fixture.ts";
import type { ResolveLayoutInput } from "./resolve-layout.ts";
import { byDefaultPlace, resolveLayout, UNPLACED_ORDER } from "./resolve-layout.ts";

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

const placeOf = (places: readonly ResolvedPlace[], id: string) => {
  const found = places.find((place) => place.place === id);
  assert.ok(found, id);

  return found;
};

const idsIn = (places: readonly ResolvedPlace[], id: string) =>
  placeOf(places, id).sections.map((resolved) => resolved.id);

const sectionIn = (places: readonly ResolvedPlace[], id: string) => {
  const found = places.flatMap((place) => place.sections).find((resolved) => resolved.id === id);
  assert.ok(found, id);

  return found;
};

describe("resolveLayout: defaults", () => {
  test("places come in catalog order; sections by default order, then their plugin's rank", () => {
    const { offered, places } = resolve({
      contributions: [
        ...RECORD_SECTIONS,
        section("zeta/notes", { order: 10, rank: 1, place: "record.side", title: "Notes" }),
      ],
    });

    assert.deepEqual(
      places.map((place) => place.place),
      ["record.side", "record.tabs"],
    );
    assert.deepEqual(idsIn(places, "record.side"), ["zeta/notes", FIELDS, RELATED]);
    assert.deepEqual(idsIn(places, "record.tabs"), [ACTIVITY]);
    assert.deepEqual(offered, [NOTES]);
    assert.equal(placeOf(places, "record.side").occupant, null);
  });

  test("an exclusive place's occupant is its first shown section; hiding it leaves none", () => {
    assert.equal(placeOf(shell(EMPTY_LAYOUT_DOC).places, "beside").occupant, DOCK);
    const hidden = shell(doc({ items: { [DOCK]: { hidden: true } } }));
    assert.equal(placeOf(hidden.places, "beside").occupant, null);
    assert.deepEqual(idsIn(hidden.places, "beside"), [DOCK]);
    assert.deepEqual(idsIn(hidden.places, "sidebar"), [NAV_HOME, NAV_OBJECTS, NAV_SETTINGS]);
  });

  test("byDefaultPlace is the resolver's order: declared order, unplaced at 100, then rank", () => {
    const early = section("a/early", {
      order: 10,
      rank: 5,
      place: "beside",
      title: "Early",
    });

    const unplaced = section("b/unplaced", {
      order: null,
      rank: 0,
      place: "beside",
      title: "B",
    });

    const tied = section("c/tied", {
      order: UNPLACED_ORDER,
      rank: 1,
      place: "beside",
      title: "C",
    });

    const late = section("d/late", { order: 101, rank: 0, place: "beside", title: "Late" });
    assert.deepEqual(
      [late, tied, unplaced, early].toSorted(byDefaultPlace).map(({ id }) => id),
      [early.id, unplaced.id, tied.id, late.id],
    );
    const contributions = [...SHELL_SECTIONS, early];

    const [first] = contributions
      .filter((contribution) => contribution.default.place === "beside")
      .toSorted(byDefaultPlace);

    const { places } = resolve({ contributions, surface: "shell" });
    assert.equal(placeOf(places, "beside").occupant, early.id);
    assert.equal(first?.id, early.id);
  });
});

describe("resolveLayout: layers", () => {
  test("everyone applies, then me; through: everyone leaves me out", () => {
    const everyone = doc({ items: { [RELATED]: { hidden: true } } });
    const me = doc({ items: { [RELATED]: { hidden: false } } });
    const both = layered(everyone, me);
    assert.equal(sectionIn(both.places, RELATED).shown, true);
    assert.equal(sectionIn(both.places, RELATED).setBy, "me");
    const preview = resolve({ layers: { everyone, me }, through: "everyone" });
    assert.equal(sectionIn(preview.places, RELATED).shown, false);
    assert.equal(sectionIn(preview.places, RELATED).hiddenBy, "everyone");
    assert.equal(sectionIn(preview.places, RELATED).setBy, "everyone");
  });

  test("a hidden section is listed, not shown; showing an offered one places it", () => {
    const { offered, places } = layered(
      doc({ items: { [FIELDS]: { hidden: true }, [NOTES]: { hidden: false } } }),
    );

    assert.equal(sectionIn(places, FIELDS).shown, false);
    assert.equal(sectionIn(places, FIELDS).hiddenBy, "everyone");
    assert.deepEqual(idsIn(places, "record.tabs"), [ACTIVITY, NOTES]);
    assert.equal(sectionIn(places, NOTES).shown, true);
    assert.deepEqual(offered, []);
  });

  test("a place move goes to the end of the place; a pinned order puts its ids first", () => {
    const moved = layered(doc({ items: { [ACTIVITY]: { place: "record.side" } } }));
    assert.deepEqual(idsIn(moved.places, "record.side"), [FIELDS, RELATED, ACTIVITY]);
    assert.deepEqual(idsIn(moved.places, "record.tabs"), []);

    const pinned = resolve({
      contributions: [
        ...RECORD_SECTIONS,
        section("zeta/notes", { order: 5, place: "record.side", title: "Notes" }),
      ],
      layers: { everyone: doc({ order: { "record.side": [RELATED, FIELDS] } }), me: doc() },
    });

    assert.deepEqual(idsIn(pinned.places, "record.side"), [RELATED, FIELDS, "zeta/notes"]);
    assert.equal(sectionIn(pinned.places, RELATED).setBy, "everyone");
    assert.equal(sectionIn(pinned.places, "zeta/notes").setBy, "default");
  });

  test("setBy, hiddenBy and optionsFrom name the layer each comes from", () => {
    const { places } = layered(
      doc({
        items: { [FIELDS]: { options: { fields: ["a1"] } }, [RELATED]: { hidden: true } },
      }),
      doc({ items: { [FIELDS]: { options: { fields: ["a2"] } } } }),
    );

    const fields = sectionIn(places, FIELDS);
    assert.deepEqual(fields.options, { fields: ["a2"] });
    assert.equal(fields.optionsFrom, "me");
    assert.equal(fields.setBy, "me");
    assert.equal(fields.hiddenBy, null);
    const related = sectionIn(places, RELATED);
    assert.equal(related.hiddenBy, "everyone");
    assert.equal(related.optionsFrom, "default");
    assert.equal(sectionIn(places, ACTIVITY).setBy, "default");
    assert.deepEqual(sectionIn(places, ACTIVITY).options, {});
  });
});

describe("resolveLayout: diagnostics", () => {
  test("an unknown section is kept and skipped", () => {
    const { diagnostics, places } = layered(
      doc({
        items: { "gone/panel": { hidden: false } },
        order: { "record.side": ["gone/panel"] },
      }),
    );

    assert.deepEqual(
      diagnostics.map(({ code, id, layer }) => ({ code, id, layer })),
      [{ code: "UNKNOWN_SECTION", id: "gone/panel", layer: "everyone" }],
    );
    assert.deepEqual(idsIn(places, "record.side"), [FIELDS, RELATED]);
  });

  test("a section whose plugin is off or that doesn't apply is reported only when a layer names it", () => {
    const contributions: LayoutContributionSummary[] = [
      ...RECORD_SECTIONS.filter((contribution) => contribution.id !== NOTES),
      section(NOTES, {
        order: null,
        place: "record.tabs",
        state: "not_applicable",
        title: "Notes",
      }),
      section("kanban/summary", {
        order: 30,
        place: "record.side",
        state: "plugin_off",
        title: "Summary",
      }),
    ];

    const untouched = resolve({ contributions });
    assert.deepEqual(untouched.diagnostics, []);
    assert.equal(sectionIn(untouched.places, "kanban/summary").shown, false);
    assert.deepEqual(untouched.offered, []);

    const named = resolve({
      contributions,
      layers: {
        everyone: doc({
          items: { [NOTES]: { hidden: false }, "kanban/summary": { hidden: false } },
        }),
        me: doc(),
      },
    });

    assert.deepEqual(
      named.diagnostics
        .map(({ code, id }) => [code, id])
        .toSorted(([left], [right]) => String(left).localeCompare(String(right))),
      [
        ["NOT_APPLICABLE", NOTES],
        ["PLUGIN_OFF", "kanban/summary"],
      ],
    );
    assert.equal(sectionIn(named.places, NOTES).shown, false);
    assert.equal(sectionIn(named.places, NOTES).state, "not_applicable");
  });

  test("a stored place that isn't an additive place of the surface is ignored", () => {
    const { diagnostics, places } = layered(doc({ items: { [RELATED]: { place: "sidebar" } } }));

    assert.deepEqual(
      diagnostics.map(({ code, id }) => [code, id]),
      [["WRONG_PLACE", RELATED]],
    );
    assert.deepEqual(idsIn(places, "record.side"), [FIELDS, RELATED]);
    const dock = shell(doc({ items: { [DOCK]: { place: "sidebar" } } }));
    assert.deepEqual(
      dock.diagnostics.map(({ code }) => code),
      ["WRONG_PLACE"],
    );
    assert.equal(placeOf(dock.places, "beside").occupant, DOCK);
  });

  test("options that fail their schema fall back to the layer below's", () => {
    const { diagnostics, places } = layered(
      doc({ items: { [FIELDS]: { options: { fields: ["a1"] } } } }),
      doc({ items: { [FIELDS]: { options: { fields: "not a list" } } } }),
    );

    assert.deepEqual(
      diagnostics.map(({ code, layer }) => [code, layer]),
      [["OPTIONS_INVALID", "me"]],
    );
    assert.deepEqual(sectionIn(places, FIELDS).options, { fields: ["a1"] });
    assert.equal(sectionIn(places, FIELDS).optionsFrom, "everyone");
  });

  test("a section's options are what the parser answers", () => {
    const { places } = resolve({
      layers: { everyone: doc({ items: { [FIELDS]: { options: { odd: true } } } }), me: doc() },
      parseOptions: keepOptions,
    });

    assert.deepEqual(sectionIn(places, FIELDS).options, { odd: true });
  });
});
