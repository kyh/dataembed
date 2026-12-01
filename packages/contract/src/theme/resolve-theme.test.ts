import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { applyLayoutOps } from "../layout/apply-layout-ops.ts";
import { layoutDocOf, layoutValuesOf } from "../layout/layout-layer.ts";
import { EMPTY_LAYOUT_DOC } from "../layout/layout-schema.ts";
import { parseOptions, SHELL_SECTIONS } from "../layout/layout.fixture.ts";
import type { ResolveLayoutInput } from "../layout/resolve-layout.ts";
import { DEFAULT_THEME_ID, resolveTheme } from "./resolve-theme.ts";
import type { ThemeSummary } from "./theme-schema.ts";

const themeOf = (id: string, title: string) =>
  ({
    description: null,
    id,
    pluginId: id.split("/")[0] ?? id,
    theme: {},
    title,
  }) satisfies ThemeSummary;

const BASE = themeOf(DEFAULT_THEME_ID, "Query");
const SPOT = themeOf("ws-today/theme", "Today");
const MINE = themeOf("ws-dusk/dusk", "Dusk");
const THEMES = [BASE, SPOT, MINE];

const input = (overrides: Partial<ResolveLayoutInput> = {}) =>
  ({
    contributions: SHELL_SECTIONS,
    layers: { everyone: EMPTY_LAYOUT_DOC, me: EMPTY_LAYOUT_DOC },
    parseOptions,
    surface: "shell",
    themes: THEMES,
    ...overrides,
  }) satisfies ResolveLayoutInput;

const theme = (overrides: Partial<ResolveLayoutInput> = {}) =>
  resolveTheme({ ...input(overrides), template: null });

const apply = (ops: Parameters<typeof applyLayoutOps>[0]["ops"]) =>
  applyLayoutOps({ ...input(), audience: "me", ops });

describe("a layout's theme", () => {
  test("is the default until a layer picks one, and the nearer layer wins", () => {
    assert.equal(theme().theme?.id, DEFAULT_THEME_ID);
    assert.equal(theme().theme?.setBy, "default");

    const everyone = { ...EMPTY_LAYOUT_DOC, theme: SPOT.id };
    const picked = theme({ layers: { everyone, me: EMPTY_LAYOUT_DOC } }).theme;
    assert.deepEqual([picked?.id, picked?.setBy], [SPOT.id, "everyone"]);

    const mine = theme({
      layers: { everyone, me: { ...EMPTY_LAYOUT_DOC, theme: MINE.id } },
    }).theme;

    assert.deepEqual([mine?.id, mine?.setBy], [MINE.id, "me"]);

    const everyonesOnly = theme({
      layers: { everyone, me: { ...EMPTY_LAYOUT_DOC, theme: MINE.id } },
      through: "everyone",
    }).theme;

    assert.deepEqual([everyonesOnly?.id, everyonesOnly?.setBy], [SPOT.id, "everyone"]);
  });

  test("falls through a pick whose theme is gone, and says so", () => {
    const gone = { ...EMPTY_LAYOUT_DOC, theme: "ws-gone/night" };
    const resolved = theme({ layers: { everyone: EMPTY_LAYOUT_DOC, me: gone } });

    assert.equal(resolved.theme?.id, DEFAULT_THEME_ID);
    assert.deepEqual(
      resolved.diagnostics.map(({ code, layer }) => [code, layer]),
      [["UNKNOWN_THEME", "me"]],
    );
  });

  test("is only the shell's", () => {
    assert.equal(theme({ surface: "home" }).theme, null);
  });

  test("a theme op picks one, a reset by its id drops the pick, and it round-trips the layer", () => {
    const picked = apply([{ id: SPOT.id, op: "theme" }]);
    assert.ok(picked.ok);
    assert.equal(picked.doc.theme, SPOT.id);
    assert.deepEqual(layoutDocOf(layoutValuesOf(picked.doc)), picked.doc);

    const dropped = apply([
      { id: SPOT.id, op: "theme" },
      { id: SPOT.id, op: "reset" },
    ]);

    assert.ok(dropped.ok);
    assert.equal(dropped.doc.theme, undefined);

    const unknown = apply([{ id: "ws-neon/theme", op: "theme" }]);

    assert.ok(!unknown.ok);
    assert.match(
      unknown.message,
      /"ws-neon\/theme" isn't a theme here\. The themes: ws-query\/theme/u,
    );
  });

  test("a theme op is refused off the shell", () => {
    const home = applyLayoutOps({
      ...input({ contributions: [], surface: "home" }),
      audience: "me",
      ops: [{ id: SPOT.id, op: "theme" }],
    });

    assert.ok(!home.ok);
    assert.match(home.message, /pick it on the shell/u);
  });
});
