import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "views",
  contributes: {},
  description: "The workspace's sidebar: home, the objects and settings.",
  icon: "panel-left",
  id: "core-nav",
  name: "Sidebar",
  tier: "core",
});
