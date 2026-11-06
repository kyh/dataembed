import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {
    templates: [
      {
        description: "Companies, People and Deals, with a Pipeline board and a few sample records.",
        id: "sales",
        objects: ["companies", "people", "deals"],
        title: "Sales",
      },
    ],
  },
  description:
    "What a new workspace starts with: People, Companies and Deals, with a few sample records.",
  icon: "layout-template",
  id: "crm-starter",
  name: "Starter objects",
  tier: "core",
});
