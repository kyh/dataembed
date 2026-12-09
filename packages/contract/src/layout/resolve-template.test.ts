import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ThemeSummary } from "../theme/theme-schema.ts";
import { applyLayoutOps } from "./apply-layout-ops.ts";
import { layoutDocOf, layoutValuesOf } from "./layout-layer.ts";
import type { LayoutDoc, TemplateSummary } from "./layout-schema.ts";
import { EMPTY_LAYOUT_DOC } from "./layout-schema.ts";
import { doc, keepOptions, section, SHELL_SECTIONS } from "./layout.fixture.ts";
import type { ResolveLayoutInput } from "./resolve-layout.ts";
import { resolveLayout } from "./resolve-layout.ts";
import { DEFAULT_TEMPLATE_ID } from "./resolve-template.ts";

const OBJECTS = "core-home/objects";
const ACTIVITY = "core-home/activity";
const ASK_SECTION = "ws-today/ask";

const HOME_SECTIONS = [
  section(OBJECTS, { order: 10, place: "home", title: "Objects" }),
  section(ACTIVITY, { order: 30, place: "home", title: "Recent activity" }),
  section(ASK_SECTION, { order: null, place: "home", title: "Ask" }),
];

const templateOf = (id: string, partial: Partial<TemplateSummary> = {}) =>
  ({
    description: null,
    frame: "sidebar",
    id,
    layouts: { home: EMPTY_LAYOUT_DOC, shell: EMPTY_LAYOUT_DOC },
    pluginId: id.split("/")[0] ?? id,
    profile: null,
    theme: null,
    title: id,
    ...partial,
  }) satisfies TemplateSummary;

const QUERY = templateOf(DEFAULT_TEMPLATE_ID, {
  theme: "ws-query/theme",
  title: "Query",
});

const TODAY = templateOf("ws-today/template", {
  frame: "tabs",
  layouts: {
    home: doc({
      items: { [ASK_SECTION]: { hidden: false } },
      order: { home: [ASK_SECTION, ACTIVITY] },
    }),
    shell: EMPTY_LAYOUT_DOC,
  },
  theme: "ws-today/theme",
  title: "Today",
});

const TEMPLATES = [QUERY, TODAY];

const themeOf = (id: string) =>
  ({
    description: null,
    id,
    pluginId: id.split("/")[0] ?? id,
    theme: {},
    title: id,
  }) satisfies ThemeSummary;

const THEMES = [themeOf("ws-query/theme"), themeOf("ws-today/theme"), themeOf("ws-dusk/dusk")];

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

    const everyones = shell({ layers: picking(TODAY.id, "everyone") }).template;
    assert.deepEqual([everyones?.id, everyones?.setBy], [TODAY.id, "everyone"]);

    const mine = shell({
      layers: {
        everyone: { ...EMPTY_LAYOUT_DOC, template: TODAY.id },
        me: { ...EMPTY_LAYOUT_DOC, template: QUERY.id },
      },
    }).template;

    assert.deepEqual([mine?.id, mine?.setBy], [QUERY.id, "me"]);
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
        shell({ layers: picking(TODAY.id) }).theme?.id,
        shell({ layers: picking(TODAY.id) }).theme?.setBy,
      ],
      ["ws-today/theme", "default"],
    );

    const over = shell({
      layers: {
        everyone: EMPTY_LAYOUT_DOC,
        me: { ...EMPTY_LAYOUT_DOC, template: TODAY.id, theme: "ws-dusk/dusk" },
      },
    }).theme;

    assert.deepEqual([over?.id, over?.setBy], ["ws-dusk/dusk", "me"]);
  });

  test("lays out the home page as its Defaults layer", () => {
    assert.deepEqual(shownOn(home()), [`${OBJECTS}:default`, `${ACTIVITY}:default`]);

    const worn = home({ template: { ...TODAY, setBy: "me" } });
    assert.equal(worn.template?.id, TODAY.id);
    assert.deepEqual(shownOn(worn), [
      `${ASK_SECTION}:default`,
      `${ACTIVITY}:default`,
      `${OBJECTS}:default`,
    ]);
  });

  test("leaves everyone's and each person's changes over it", () => {
    const hidden = home({
      layers: {
        everyone: doc({ items: { [ASK_SECTION]: { hidden: true } } }),
        me: EMPTY_LAYOUT_DOC,
      },
      template: { ...TODAY, setBy: "me" },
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

    const picked = applyLayoutOps({ ...input, ops: [{ id: TODAY.id, op: "template" }] });
    assert.ok(picked.ok);
    assert.equal(picked.doc.template, TODAY.id);
    assert.deepEqual(layoutDocOf(layoutValuesOf(picked.doc)), picked.doc);

    const dropped = applyLayoutOps({
      ...input,
      ops: [
        { id: TODAY.id, op: "template" },
        { id: TODAY.id, op: "reset" },
      ],
    });

    assert.ok(dropped.ok);
    assert.equal(dropped.doc.template, undefined);

    const unknown = applyLayoutOps({ ...input, ops: [{ id: "ws-neon/template", op: "template" }] });
    assert.ok(!unknown.ok);
    assert.match(
      unknown.message,
      /"ws-neon\/template" isn't a template here\. The templates: ws-query\/template/u,
    );

    const offShell = applyLayoutOps({
      ...input,
      contributions: HOME_SECTIONS,
      ops: [{ id: TODAY.id, op: "template" }],
      surface: "home",
    });

    assert.ok(!offShell.ok);
    assert.match(offShell.message, /A template is the whole app's: pick it on the shell/u);
  });
});
