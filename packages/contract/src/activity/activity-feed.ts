import type { ActivityEntry, ActivityFeedRow } from "./activity-schema.ts";

const runKey = (entry: ActivityEntry) =>
  entry.kind === "layer_updated" &&
  entry.undo.state !== "undone" &&
  entry.revertsActivityId === null
    ? JSON.stringify([entry.actor.id, entry.audience, entry.target])
    : null;

/**
 * Entries folded onto the rows read before them: a run of layout changes is one row, since someone
 * adjusting a view's filter, sort and columns did one thing, not one per click. Entries come newest
 * first, so a row keeps the newest, its time and its Undo, with how many it stands for. An undone
 * change and an undo stay rows of their own.
 */
export const foldFeed = (
  entries: readonly ActivityEntry[],
  before: readonly ActivityFeedRow[] = [],
) => {
  const rows = before.map((row) => ({ ...row }));

  for (const entry of entries) {
    const last = rows.at(-1);
    const key = runKey(entry);

    if (last !== undefined && key !== null && key === runKey(last.entry)) {
      last.count += 1;
    } else {
      rows.push({ count: 1, entry });
    }
  }

  return rows;
};
