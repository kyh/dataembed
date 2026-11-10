// Previews with the contract's `applyLayoutOps` and `resolveLayout`, as the server saves.
import { applyLayoutOps } from "@repo/contract/layout/apply-layout-ops";
import type { Layout, LayoutOp } from "@repo/contract/layout/layout-schema";
import { isCustomized } from "@repo/contract/layout/layout-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { resolveLayout } from "@repo/contract/layout/resolve-layout";

export const titleIn = (layout: Layout) => (id: string) =>
  layout.contributions.find((contribution) => contribution.id === id)?.title ?? id;

export type Preview = { layout: Layout; ok: true } | { error: string; ok: false };

/** An op that no longer applies (the layout changed under it) is the error. */
export const previewLayout = (
  layout: Layout,
  ops: readonly LayoutOp[],
  parseOptions: OptionsParser,
): Preview => {
  if (ops.length === 0) {
    return { layout, ok: true };
  }
  const layers = { everyone: layout.layers.everyone.doc, me: layout.layers.me.doc };
  const applied = applyLayoutOps({
    audience: "me",
    contributions: layout.contributions,
    layers,
    ops,
    parseOptions,
    surface: layout.surface,
  });
  if (!applied.ok) {
    return { error: applied.message, ok: false };
  }
  const resolved = resolveLayout({
    contributions: layout.contributions,
    layers: { ...layers, me: applied.doc },
    parseOptions,
    surface: layout.surface,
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
  };
};
