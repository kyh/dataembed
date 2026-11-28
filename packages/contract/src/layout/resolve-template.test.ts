import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ThemeSummary } from "../theme/theme-schema";
import { applyLayoutOps } from "./apply-layout-ops";
import { layoutDocOf, layoutValuesOf } from "./layout-layer";
import type { LayoutDoc, TemplateSummary } from "./layout-schema";
import { EMPTY_LAYOUT_DOC } from "./layout-schema";
import { doc, keepOptions, section, SHELL_SECTIONS } from "./layout.fixture";
import type { ResolveLayoutInput } from "./resolve-layout";
import { resolveLayout } from "./resolve-layout";
import { DEFAULT_TEMPLATE_ID } from "./resolve-template";

const OBJECTS = "core-home/objects";
const ACTIVITY = "core-home/activity";
const TODAY = "ws-youspot/today";

const HOME_SECTIONS = [
  section(OBJECTS, { order: 10, place: "home", title: "Objects" }),
  section(ACTIVITY, { order: 30, place: "home", title: "Recent activity" }),
  section(TODAY, { order: null, place: "home", title: "Today" }),
];

const templateOf = (id: string, partial: Partial<TemplateSummary> = {}) =>
  ({
    description: null,
    frame: "sidebar",
    id,
    layouts: { home: EMPTY_LAYOUT_DOC, shell: EMPTY_LAYOUT_DOC },
    pluginId: id.split("/")[0] ?? id,
    theme: null,
    title: id,
    ...partial,
  }) satisfies TemplateSummary;

const FIELDNOTE = templateOf(DEFAULT_TEMPLATE_ID, {
  theme: "ws-fieldnote/theme",
  title: "Fieldnote",
});

const YOUSPOT = templateOf("ws-youspot/template", {
  frame: "tabs",
  layouts: {
    home: doc({ items: { [TODAY]: { hidden: false } }, order: { home: [TODAY, ACTIVITY] } }),
    shell: EMPTY_LAYOUT_DOC,
  },
  theme: "ws-youspot/theme",
  title: "YouSpot",
});

const TEMPLATES = [FIELDNOTE, YOUSPOT];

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

const picking = (template: string | undefined, layer: "everyone" | "me" = "me") => ({
  ...NONE,
  [layer]: { ...EMPTY_LAYOUT_DOC, ...(template !== undefined && { template }) } satisfies LayoutDoc,
});

const shell = (overrides: Partial<ResolveLayoutInput> = {}) =>
  resolveLayout({
    contributions: SHELL_SECTIONS,
    layers: NONE,
    parseOptions: keepOptions,
    templates: TEMPLATES,
    surface: "shell",
    themes: THEMES,
    ...overrides,
  });

const home = (overrides: Partial<ResolveLayoutInput> = {}) =>
  resolveLayout({
    contributions: HOME_SECTIONS,
    layers: NONE,
    parseOptions: keepOptions,
    templates: TEMPLATES,
    surface: "home",
    ...overrides,
  });

const shownOn = (layout: ReturnType<typeof resolveLayout>) =>
  layout.places.flatMap((place) =>
    place.sections.filter(({ shown }) => shown).map(({ id, setBy }) => `${id}:${setBy}`),
  );

describe("a layout's template", () => {
  test("is the default template until a layer picks one, and the nearer layer wins", () => {
    assert.deepEqual(
      [shell().template?.id, shell().template?.setBy],
      [DEFAULT_TEMPLATE_ID, "default"],
    );

    const everyones = shell({ layers: picking(YOUSPOT.id, "everyone") }).template;
    assert.deepEqual([everyones?.id, everyones?.setBy], [YOUSPOT.id, "everyone"]);

    const mine = shell({
      layers: {
        everyone: { ...EMPTY_LAYOUT_DOC, template: YOUSPOT.id },
        me: { ...EMPTY_LAYOUT_DOC, template: FIELDNOTE.id },
      },
    }).template;

    assert.deepEqual([mine?.id, mine?.setBy], [FIELDNOTE.id, "me"]);
  });

  test("falls through a pick whose template is gone, and says so on the shell", () => {
    const resolved = shell({ layers: picking("ws-gone/template") });

    assert.equal(resolved.template?.id, DEFAULT_TEMPLATE_ID);
    assert.deepEqual(
      resolved.diagnostics.map(({ code, layer }) => [code, layer]),
      [["UNKNOWN_TEMPLATE", "me"]],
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
        me: { ...EMPTY_LAYOUT_DOC, template: YOUSPOT.id, theme: "ws-dusk/dusk" },
      },
    }).theme;

    assert.deepEqual([over?.id, over?.setBy], ["ws-dusk/dusk", "me"]);
  });

  test("lays out the home page as its Defaults layer", () => {
    assert.deepEqual(shownOn(home()), [`${OBJECTS}:default`, `${ACTIVITY}:default`]);

    const worn = home({ template: { ...YOUSPOT, setBy: "me" } });
    assert.equal(worn.template?.id, YOUSPOT.id);
    assert.deepEqual(shownOn(worn), [
      `${TODAY}:default`,
      `${ACTIVITY}:default`,
      `${OBJECTS}:default`,
    ]);
  });

  test("leaves everyone's and each person's changes over it", () => {
    const hidden = home({
      layers: { everyone: doc({ items: { [TODAY]: { hidden: true } } }), me: EMPTY_LAYOUT_DOC },
      template: { ...YOUSPOT, setBy: "me" },
    });

    assert.deepEqual(shownOn(hidden), [`${ACTIVITY}:default`, `${OBJECTS}:default`]);
  });

  test("a template op picks one, a reset by its id drops the pick, and it round-trips the layer", () => {
    const input = {
      audience: "me",
      contributions: SHELL_SECTIONS,
      layers: NONE,
      parseOptions: keepOptions,
      templates: TEMPLATES,
      surface: "shell",
      themes: THEMES,
    } as const;

    const picked = applyLayoutOps({ ...input, ops: [{ id: YOUSPOT.id, op: "template" }] });
    assert.ok(picked.ok);
    assert.equal(picked.doc.template, YOUSPOT.id);
    assert.deepEqual(layoutDocOf(layoutValuesOf(picked.doc)), picked.doc);

    const dropped = applyLayoutOps({
      ...input,
      ops: [
        { id: YOUSPOT.id, op: "template" },
        { id: YOUSPOT.id, op: "reset" },
      ],
    });

    assert.ok(dropped.ok);
    assert.equal(dropped.doc.template, undefined);

    const unknown = applyLayoutOps({ ...input, ops: [{ id: "ws-neon/template", op: "template" }] });
    assert.ok(!unknown.ok);
    assert.match(
      unknown.message,
      /"ws-neon\/template" isn't a template here\. The templates: ws-fieldnote\/template/u,
    );

    const offShell = applyLayoutOps({
      ...input,
      contributions: HOME_SECTIONS,
      ops: [{ id: YOUSPOT.id, op: "template" }],
      surface: "home",
    });

    assert.ok(!offShell.ok);
    assert.match(offShell.message, /A template is the whole app's: pick it on the shell/u);
  });
});
