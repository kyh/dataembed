import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "views",
  contributes: {},
  description: "The workspace's home page: its objects, the first steps and recent activity.",
  icon: "house",
  id: "core-home",
  name: "Home",
  tier: "core",
});
