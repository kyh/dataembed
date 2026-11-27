import type { Audience } from "../layer/layer-schema";
import type { LayoutDiagnostic, ResolvedTheme } from "../layout/layout-schema";
import type { ResolveLayoutInput } from "../layout/resolve-layout";

/** The theme every workspace wears until a layer picks another. */
export const DEFAULT_THEME_ID = "themes/fieldnote";

const THEME_LAYERS = ["me", "everyone"] as const satisfies readonly Audience[];

/** The nearer layer's pick wins; a pick no theme answers to any longer falls through, reported. */
export const resolveTheme = ({
  layers,
  surface,
  themes = [],
}: Pick<ResolveLayoutInput, "layers" | "surface" | "themes">) => {
  const diagnostics: LayoutDiagnostic[] = [];

  if (surface !== "shell") {
    return { diagnostics, theme: null };
  }

  const byId = new Map(themes.map((theme) => [theme.id, theme]));

  for (const layer of THEME_LAYERS) {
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
