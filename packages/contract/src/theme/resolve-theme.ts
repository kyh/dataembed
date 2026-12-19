import type { Audience, LayerSource } from "../layer/layer-schema.ts";
import { AUDIENCES } from "../layer/layer-schema.ts";
import type { LayoutDiagnostic, ResolvedTheme } from "../layout/layout-schema.ts";
import type { ResolveLayoutInput } from "../layout/resolve-layout.ts";
import type { ThemeSummary } from "./theme-schema.ts";

export const layersThrough = (through: Audience | undefined) =>
  through === undefined ? AUDIENCES : AUDIENCES.slice(0, AUDIENCES.indexOf(through) + 1);

/** The look every workspace wears until a layer picks another theme. */
export const BASE_THEME = {
  description:
    "Warm greys and near-black ink, with thin borders, Inter and softly rounded corners.",
  id: "dataembed/base",
  pluginId: "dataembed",
  theme: {
    colors: {
      dark: {
        accent: "oklch(29% 0.006 70)",
        "muted-foreground": "oklch(65.5% 0.008 80)",
        popover: "oklch(24% 0.006 70)",
        "shell-frame": "oklch(16% 0.005 70)",
        sidebar: "oklch(16% 0.005 70)",
      },
      light: {
        border: "oklch(21% 0.006 70 / 9%)",
        input: "oklch(21% 0.006 70 / 14%)",
        "muted-foreground": "oklch(47% 0.008 80)",
        "shell-frame": "oklch(95.2% 0.005 95)",
        sidebar: "oklch(95.2% 0.005 95)",
      },
    },
    fonts: { heading: "inter", sans: "inter" },
    radius: 0.5,
  },
  title: "Base",
} as const satisfies ThemeSummary;

/**
 * The nearer layer's pick wins, among the layers `through` reads; a pick no theme answers to any
 * longer falls through, reported, to the base theme.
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

  const byId = new Map([BASE_THEME, ...themes].map((theme) => [theme.id, theme]));

  for (const layer of layersThrough(through).toReversed()) {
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
        message: `No theme ${id} any longer: its plugin is gone.`,
      });
    }
  }

  return {
    diagnostics,
    theme: { ...BASE_THEME, setBy: "default" satisfies LayerSource } satisfies ResolvedTheme,
  };
};
