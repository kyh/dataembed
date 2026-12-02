import type { ActivityEntry } from "@repo/contract/activity/activity-schema";

const layoutKey = (entry: ActivityEntry) =>
  entry.kind === "layer_updated" &&
  entry.undo.state === "undoable" &&
  entry.revertsActivityId === null
    ? JSON.stringify([entry.actor.id, entry.audience, entry.target])
    : null;

/**
 * The feed with a run of layout changes folded into one row: someone adjusting a view's filter,
 * sort and columns is one thing they did, not a row for each. Entries come newest first, so a row
 * keeps the newest, its time and its Undo, with how many it stands for. An undone change and an undo stay rows of their own.
 */
export const foldFeed = (entries: readonly ActivityEntry[]) => {
  const rows: { count: number; entry: ActivityEntry }[] = [];

  for (const entry of entries) {
    const last = rows.at(-1);
    const key = layoutKey(entry);

    if (last !== undefined && key !== null && key === layoutKey(last.entry)) {
      last.count += 1;
    } else {
      rows.push({ count: 1, entry });
    }
  }

  return rows;
};
