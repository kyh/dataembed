/**
 * The table view: every object's records as a grid. A plugin that is only a manifest (O12): its
 * app binding is the host's own table, in `apps/web` (`src/plugins/core-views.tsx`), because the
 * table is also every other view type's `Original`.
 */
import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "views",
  contributes: {},
  description: "Show an object's records as a table you can sort, filter and edit in place.",
  icon: "table",
  id: "core-views",
  name: "Table view",
  tier: "core",
});
