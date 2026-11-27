import { AUDIENCES } from "../layer/layer-schema";
import type { LayoutDiagnostic, ResolvedTheme } from "../layout/layout-schema";
import type { ResolveLayoutInput } from "../layout/resolve-layout";

/** The theme every workspace wears until a layer picks another. */
export const DEFAULT_THEME_ID = "themes/fieldnote";

/**
 * The nearer layer's pick wins, among the layers `through` reads; a pick no theme answers to any
 * longer falls through, reported.
 */
export const resolveTheme = ({
  layers,
  surface,
  themes = [],
  through,
}: Pick<ResolveLayoutInput, "layers" | "surface" | "themes" | "through">) => {
  const diagnostics: LayoutDiagnostic[] = [];

  if (surface !== "shell") {
    return { diagnostics, theme: null };
  }

  const byId = new Map(themes.map((theme) => [theme.id, theme]));

  const read =
    through === undefined ? AUDIENCES : AUDIENCES.slice(0, AUDIENCES.indexOf(through) + 1);

  for (const layer of read.toReversed()) {
    const id = layers[layer].theme;
    const picked = id === undefined ? undefined : byId.get(id);

    if (picked !== undefined) {
      return { diagnostics, theme: { ...picked, setBy: layer } satisfies ResolvedTheme };
    }

    if (id !== undefined) {
      diagnostics.push({
        code: "UNKNOWN_THEME",
        id,
        layer,
        message: `No theme ${id} any longer: its plugin is gone or off.`,
      });
    }
  }

  const fallback = byId.get(DEFAULT_THEME_ID) ?? themes[0];

  return {
    diagnostics,
    theme:
      fallback === undefined ? null : ({ ...fallback, setBy: "default" } satisfies ResolvedTheme),
  };
};
