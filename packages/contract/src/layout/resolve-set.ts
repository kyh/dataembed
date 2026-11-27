import type { Audience } from "../layer/layer-schema";
import { AUDIENCES } from "../layer/layer-schema";
import type { LayoutDiagnostic, LayoutDoc, ResolvedSet, SetSummary } from "./layout-schema";

/** The set every workspace wears until a layer picks another. */
export const DEFAULT_SET_ID = "ws-fieldnote/set";

export const layersThrough = (through: Audience | undefined) =>
  through === undefined ? AUDIENCES : AUDIENCES.slice(0, AUDIENCES.indexOf(through) + 1);

/**
 * The nearer layer's pick wins, among the layers `through` reads; a pick no set answers to any
 * longer falls through, reported.
 */
export const resolveSet = ({
  picks,
  sets = [],
  through,
}: {
  picks: Readonly<Record<Audience, LayoutDoc>>;
  sets?: readonly SetSummary[];
  through?: Audience;
}) => {
  const diagnostics: LayoutDiagnostic[] = [];
  const byId = new Map(sets.map((set) => [set.id, set]));

  for (const layer of layersThrough(through).toReversed()) {
    const id = picks[layer].set;
    const picked = id === undefined ? undefined : byId.get(id);

    if (picked !== undefined) {
      return { diagnostics, set: { ...picked, setBy: layer } satisfies ResolvedSet };
    }

    if (id !== undefined) {
      diagnostics.push({
        code: "UNKNOWN_SET",
        id,
        layer,
        message: `No set ${id} any longer: its plugin is gone.`,
      });
    }
  }

  const fallback = byId.get(DEFAULT_SET_ID);

  return {
    diagnostics,
    set: fallback === undefined ? null : ({ ...fallback, setBy: "default" } satisfies ResolvedSet),
  };
};
