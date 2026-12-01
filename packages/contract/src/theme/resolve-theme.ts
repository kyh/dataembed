import type { LayerSource } from "../layer/layer-schema.ts";
import type { LayoutDiagnostic, ResolvedTemplate, ResolvedTheme } from "../layout/layout-schema.ts";
import type { ResolveLayoutInput } from "../layout/resolve-layout.ts";
import { layersThrough } from "../layout/resolve-template.ts";

/** The theme a workspace wears when neither a layer nor its template picks one that is there. */
export const DEFAULT_THEME_ID = "ws-query/theme";

/**
 * The nearer layer's pick wins, among the layers `through` reads, then the template's; a pick no theme
 * answers to any longer falls through, reported.
 */
export const resolveTheme = ({
  layers,
  template,
  surface,
  themes = [],
  through,
}: Pick<ResolveLayoutInput, "layers" | "surface" | "themes" | "through"> & {
  template: ResolvedTemplate | null;
}) => {
  const diagnostics: LayoutDiagnostic[] = [];

  if (surface !== "shell") {
    return { diagnostics, theme: null };
  }

  const byId = new Map(themes.map((theme) => [theme.id, theme]));

  const picks: { id: string | undefined; layer: LayerSource }[] = [
    ...layersThrough(through)
      .toReversed()
      .map((layer) => ({ id: layers[layer].theme, layer })),
    { id: template?.theme ?? undefined, layer: "default" },
  ];

  for (const { id, layer } of picks) {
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

  const fallback = byId.get(DEFAULT_THEME_ID) ?? themes[0];

  return {
    diagnostics,
    theme:
      fallback === undefined ? null : ({ ...fallback, setBy: "default" } satisfies ResolvedTheme),
  };
};
