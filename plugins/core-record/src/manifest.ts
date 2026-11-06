import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "views",
  contributes: {},
  description: "A record's page: its fields, related records and activity.",
  icon: "file-text",
  id: "core-record",
  name: "Record page",
  tier: "core",
});
