const SHOWN = 4;

/**
 * The views to show first: one of each kind before a second of any, in the order they came. The
 * rest wait behind "More views", unless only one would.
 */
export const bestViews = <TView extends { id: string; sketch: string }>(
  views: readonly TView[],
) => {
  const firstOfKind = views.filter(
    (view, index) => views.findIndex(({ sketch }) => sketch === view.sketch) === index,
  );

  const others = views.filter((view) => !firstOfKind.includes(view));
  const picked = new Set([...firstOfKind, ...others].slice(0, SHOWN));
  const more = views.filter((view) => !picked.has(view));

  return more.length > 1
    ? { best: views.filter((view) => picked.has(view)), more }
    : { best: [...views], more: [] };
};
