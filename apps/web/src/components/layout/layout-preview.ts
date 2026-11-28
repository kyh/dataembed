import { applyLayoutOps } from "@repo/contract/layout/apply-layout-ops";
import type { Layout, LayoutOp } from "@repo/contract/layout/layout-schema";
import { isCustomized } from "@repo/contract/layout/layout-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { resolveLayout } from "@repo/contract/layout/resolve-layout";

export const titleIn = (layout: Layout) => (id: string) =>
  layout.contributions.find((contribution) => contribution.id === id)?.title ??
  layout.templates.find((template) => template.id === id)?.title ??
  layout.themes.find((theme) => theme.id === id)?.title ??
  id;

type Preview = { layout: Layout; ok: true } | { error: string; ok: false };

/** An op that no longer applies (the layout changed under it) is the error. */
export const previewLayout = (
  layout: Layout,
  ops: readonly LayoutOp[],
  parseOptions: OptionsParser,
) => {
  if (ops.length === 0) {
    return { layout, ok: true } satisfies Preview;
  }

  const layers = { everyone: layout.layers.everyone.doc, me: layout.layers.me.doc };

  const applied = applyLayoutOps({
    audience: "me",
    contributions: layout.contributions,
    layers,
    ops,
    parseOptions,
    template: layout.template,
    templates: layout.templates,
    surface: layout.surface,
    themes: layout.themes,
  });

  if (!applied.ok) {
    return { error: applied.message, ok: false } satisfies Preview;
  }

  const resolved = resolveLayout({
    contributions: layout.contributions,
    layers: { ...layers, me: applied.doc },
    parseOptions,
    template: layout.template,
    templates: layout.templates,
    surface: layout.surface,
    themes: layout.themes,
  });

  return {
    layout: {
      ...layout,
      ...resolved,
      layers: {
        ...layout.layers,
        me: { customized: isCustomized(applied.doc), doc: applied.doc },
      },
    },
    ok: true,
  } satisfies Preview;
};
