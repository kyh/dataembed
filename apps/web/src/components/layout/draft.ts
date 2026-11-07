/**
 * A layout's edit mode as data: the ops a person made so far, the layer they apply to, and the
 * section whose options are open. Pure, so the preview is the contract's own `applyLayoutOps` and
 * `resolveLayout`, the code the server saves with.
 */
import { applyLayoutOps } from "@repo/contract/layout/apply-layout-ops";
import type { Audience, Layout, LayoutOp } from "@repo/contract/layout/layout-schema";
import { isCustomized } from "@repo/contract/layout/layout-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { resolveLayout } from "@repo/contract/layout/resolve-layout";

export interface LayoutDraft {
  /** The layer the ops change: only the viewer's (`me`), or everyone's. */
  audience: Audience;
  /** The section whose Configure sheet is open; null when none is. */
  configuring: string | null;
  ops: LayoutOp[];
}

export type DraftAction =
  | { type: "audience"; audience: Audience }
  | { type: "configure"; id: string | null }
  | { type: "op"; op: LayoutOp }
  | { type: "start" }
  | { type: "stop" }
  | { type: "undo" };

/** What editing starts from: nothing changed yet, for the viewer only. */
export const NEW_DRAFT: LayoutDraft = { audience: "me", configuring: null, ops: [] };

/**
 * The draft after `action`; null while not editing. Ops don't depend on the layer, so switching
 * the audience keeps them and points them at the other layer.
 */
export const draftReducer = (
  draft: LayoutDraft | null,
  action: DraftAction,
): LayoutDraft | null => {
  switch (action.type) {
    case "start": {
      return NEW_DRAFT;
    }
    case "stop": {
      return null;
    }
    case "audience": {
      return draft && { ...draft, audience: action.audience };
    }
    case "configure": {
      return draft && { ...draft, configuring: action.id };
    }
    case "op": {
      return draft && { ...draft, configuring: null, ops: [...draft.ops, action.op] };
    }
    case "undo": {
      return draft && { ...draft, ops: draft.ops.slice(0, -1) };
    }
    default: {
      return action satisfies never;
    }
  }
};

/** A section's title in `layout`; its id when the layout no longer has it. */
export const titleIn = (layout: Layout) => (id: string) =>
  layout.contributions.find((contribution) => contribution.id === id)?.title ?? id;

export type Preview = { layout: Layout; ok: true } | { error: string; ok: false };

/**
 * The layout as the draft would save it: its ops applied to its layer, then the layers resolved
 * up to that layer (the "Everyone" preview leaves the viewer's own changes out). An op that no
 * longer applies (the layout changed under the draft) is the error.
 */
export const previewLayout = (
  layout: Layout,
  draft: LayoutDraft,
  parseOptions: OptionsParser,
): Preview => {
  const layers = { everyone: layout.layers.everyone.doc, me: layout.layers.me.doc };
  const applied = applyLayoutOps({
    audience: draft.audience,
    contributions: layout.contributions,
    layers,
    ops: draft.ops,
    parseOptions,
    surface: layout.surface,
  });
  if (!applied.ok) {
    return { error: applied.message, ok: false };
  }
  const docs = { ...layers, [draft.audience]: applied.doc };
  const resolved = resolveLayout({
    contributions: layout.contributions,
    layers: docs,
    parseOptions,
    surface: layout.surface,
    through: draft.audience,
  });
  return {
    layout: {
      ...layout,
      ...resolved,
      layers: {
        ...layout.layers,
        [draft.audience]: {
          ...layout.layers[draft.audience],
          customized: isCustomized(applied.doc),
          doc: applied.doc,
        },
      },
    },
    ok: true,
  };
};
