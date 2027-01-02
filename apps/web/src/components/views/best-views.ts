const SHOWN = 4;
const TELLING_KINDS = ["page", "queue", "map", "timeline", "kanban/board", "table"];

interface RankedView {
  id: string;
  /** Made by someone, not only on offer. */
  saved: boolean;
  sketch: string;
}

const rankOf = ({ saved, sketch }: RankedView) => {
  const rank = sketch === "queue" && !saved ? -1 : TELLING_KINDS.indexOf(sketch);

  return rank === -1 ? TELLING_KINDS.length : rank;
};

/**
 * The views to show first, in the order they came: one of each kind before a second of any, the
 * kinds that say the most about the data ahead. A queue is one only once it's saved: any select
 * could make one, but few are there to decide. The rest wait behind "More views", unless only one
 * would.
 */
export const bestViews = <TView extends RankedView>(views: readonly TView[]) => {
  const firstOfKind = views
    .filter((view, index) => views.findIndex(({ sketch }) => sketch === view.sketch) === index)
    .toSorted((a, b) => rankOf(a) - rankOf(b));

  const others = views.filter((view) => !firstOfKind.includes(view));
  const picked = new Set([...firstOfKind, ...others].slice(0, SHOWN));
  const more = views.filter((view) => !picked.has(view));

  return more.length > 1
    ? { best: views.filter((view) => picked.has(view)), more }
    : { best: [...views], more: [] };
};
