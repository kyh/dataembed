import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ThemeSummary } from "../theme/theme-schema";
import { applyLayoutOps } from "./apply-layout-ops";
import { layoutDocOf, layoutValuesOf } from "./layout-layer";
import type { LayoutDoc, SetSummary } from "./layout-schema";
import { EMPTY_LAYOUT_DOC } from "./layout-schema";
import { doc, keepOptions, section, SHELL_SECTIONS } from "./layout.fixture";
import type { ResolveLayoutInput } from "./resolve-layout";
import { resolveLayout } from "./resolve-layout";
import { DEFAULT_SET_ID } from "./resolve-set";

const OBJECTS = "core-home/objects";
const ACTIVITY = "core-home/activity";
const TODAY = "ws-youspot/today";

const HOME_SECTIONS = [
  section(OBJECTS, { order: 10, place: "home", title: "Objects" }),
  section(ACTIVITY, { order: 30, place: "home", title: "Recent activity" }),
  section(TODAY, { order: null, place: "home", title: "Today" }),
];

const setOf = (id: string, partial: Partial<SetSummary> = {}) =>
  ({
    description: null,
    frame: "sidebar",
    id,
    layouts: { home: EMPTY_LAYOUT_DOC, shell: EMPTY_LAYOUT_DOC },
    pluginId: id.split("/")[0] ?? id,
    theme: null,
    title: id,
    ...partial,
  }) satisfies SetSummary;

const FIELDNOTE = setOf(DEFAULT_SET_ID, { theme: "ws-fieldnote/theme", title: "Fieldnote" });

const YOUSPOT = setOf("ws-youspot/set", {
  frame: "tabs",
  layouts: {
    home: doc({ items: { [TODAY]: { hidden: false } }, order: { home: [TODAY, ACTIVITY] } }),
    shell: EMPTY_LAYOUT_DOC,
  },
  theme: "ws-youspot/theme",
  title: "YouSpot",
});

const SETS = [FIELDNOTE, YOUSPOT];

const themeOf = (id: string) =>
  ({
    description: null,
    id,
    pluginId: id.split("/")[0] ?? id,
    theme: {},
    title: id,
  }) satisfies ThemeSummary;

const THEMES = [
  themeOf("ws-fieldnote/theme"),
  themeOf("ws-youspot/theme"),
  themeOf("ws-dusk/dusk"),
];

const NONE = { everyone: EMPTY_LAYOUT_DOC, me: EMPTY_LAYOUT_DOC };

const picking = (set: string | undefined, layer: "everyone" | "me" = "me") => ({
  ...NONE,
  [layer]: { ...EMPTY_LAYOUT_DOC, ...(set !== undefined && { set }) } satisfies LayoutDoc,
});

const shell = (overrides: Partial<ResolveLayoutInput> = {}) =>
  resolveLayout({
    contributions: SHELL_SECTIONS,
    layers: NONE,
    parseOptions: keepOptions,
    sets: SETS,
    surface: "shell",
    themes: THEMES,
    ...overrides,
  });

const home = (overrides: Partial<ResolveLayoutInput> = {}) =>
  resolveLayout({
    contributions: HOME_SECTIONS,
    layers: NONE,
    parseOptions: keepOptions,
    sets: SETS,
    surface: "home",
    ...overrides,
  });

const shownOn = (layout: ReturnType<typeof resolveLayout>) =>
  layout.places.flatMap((place) =>
    place.sections.filter(({ shown }) => shown).map(({ id, setBy }) => `${id}:${setBy}`),
  );

describe("a layout's set", () => {
  test("is the default set until a layer picks one, and the nearer layer wins", () => {
    assert.deepEqual([shell().set?.id, shell().set?.setBy], [DEFAULT_SET_ID, "default"]);

    const everyones = shell({ layers: picking(YOUSPOT.id, "everyone") }).set;
    assert.deepEqual([everyones?.id, everyones?.setBy], [YOUSPOT.id, "everyone"]);

    const mine = shell({
      layers: {
        everyone: { ...EMPTY_LAYOUT_DOC, set: YOUSPOT.id },
        me: { ...EMPTY_LAYOUT_DOC, set: FIELDNOTE.id },
      },
    }).set;

    assert.deepEqual([mine?.id, mine?.setBy], [FIELDNOTE.id, "me"]);
  });

  test("falls through a pick whose set is gone, and says so on the shell", () => {
    const resolved = shell({ layers: picking("ws-gone/set") });

    assert.equal(resolved.set?.id, DEFAULT_SET_ID);
    assert.deepEqual(
      resolved.diagnostics.map(({ code, layer }) => [code, layer]),
      [["UNKNOWN_SET", "me"]],
    );
  });

  test("wears its theme under a layer's theme pick", () => {
    assert.deepEqual(
      [
        shell({ layers: picking(YOUSPOT.id) }).theme?.id,
        shell({ layers: picking(YOUSPOT.id) }).theme?.setBy,
      ],
      ["ws-youspot/theme", "default"],
    );

    const over = shell({
      layers: {
        everyone: EMPTY_LAYOUT_DOC,
        me: { ...EMPTY_LAYOUT_DOC, set: YOUSPOT.id, theme: "ws-dusk/dusk" },
      },
    }).theme;

    assert.deepEqual([over?.id, over?.setBy], ["ws-dusk/dusk", "me"]);
  });

  test("lays out the home page as its Defaults layer", () => {
    assert.deepEqual(shownOn(home()), [`${OBJECTS}:default`, `${ACTIVITY}:default`]);

    const worn = home({ set: { ...YOUSPOT, setBy: "me" } });
    assert.equal(worn.set?.id, YOUSPOT.id);
    assert.deepEqual(shownOn(worn), [
      `${TODAY}:default`,
      `${ACTIVITY}:default`,
      `${OBJECTS}:default`,
    ]);
  });

  test("leaves everyone's and each person's changes over it", () => {
    const hidden = home({
      layers: { everyone: doc({ items: { [TODAY]: { hidden: true } } }), me: EMPTY_LAYOUT_DOC },
      set: { ...YOUSPOT, setBy: "me" },
    });

    assert.deepEqual(shownOn(hidden), [`${ACTIVITY}:default`, `${OBJECTS}:default`]);
  });

  test("a set op picks one, a reset by its id drops the pick, and it round-trips the layer", () => {
    const input = {
      audience: "me",
      contributions: SHELL_SECTIONS,
      layers: NONE,
      parseOptions: keepOptions,
      sets: SETS,
      surface: "shell",
      themes: THEMES,
    } as const;

    const picked = applyLayoutOps({ ...input, ops: [{ id: YOUSPOT.id, op: "set" }] });
    assert.ok(picked.ok);
    assert.equal(picked.doc.set, YOUSPOT.id);
    assert.deepEqual(layoutDocOf(layoutValuesOf(picked.doc)), picked.doc);

    const dropped = applyLayoutOps({
      ...input,
      ops: [
        { id: YOUSPOT.id, op: "set" },
        { id: YOUSPOT.id, op: "reset" },
      ],
    });

    assert.ok(dropped.ok);
    assert.equal(dropped.doc.set, undefined);

    const unknown = applyLayoutOps({ ...input, ops: [{ id: "ws-neon/set", op: "set" }] });
    assert.ok(!unknown.ok);
    assert.match(unknown.message, /"ws-neon\/set" isn't a set here\. The sets: ws-fieldnote\/set/u);

    const offShell = applyLayoutOps({
      ...input,
      contributions: HOME_SECTIONS,
      ops: [{ id: YOUSPOT.id, op: "set" }],
      surface: "home",
    });

    assert.ok(!offShell.ok);
    assert.match(offShell.message, /A set is the whole app's: pick it on the shell/u);
  });
});
