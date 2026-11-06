import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "views",
  contributes: {},
  description: "Show an object's records as a board, in a column per option of a select field.",
  icon: "square-kanban",
  id: "kanban",
  name: "Board views",
  tier: "default",
});
