import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {},
  description:
    "What a new workspace starts with: People, Companies and Deals, with a few sample records.",
  icon: "layout-template",
  id: "crm-starter",
  name: "Starter objects",
  tier: "core",
});
