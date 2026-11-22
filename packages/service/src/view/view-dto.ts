import type { View } from "@repo/contract/view/view-schema";
import type { views } from "@repo/db/drizzle-schema";

export type ViewRow = typeof views.$inferSelect;

export const toView = (
  row: ViewRow,
  resolved: Pick<View, "config" | "mine" | "type">,
  typeState: View["typeState"],
) => ({
  config: resolved.config,
  id: row.id,
  mine: resolved.mine,
  name: row.name,
  objectId: row.objectId,
  position: row.position,
  type: resolved.type,
  typeState,
});
