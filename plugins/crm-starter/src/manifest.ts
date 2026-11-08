import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {
    samples: [
      {
        description: "20 companies, 40 people and 30 deals, with a Pipeline board.",
        icon: "layout-template",
        id: "sales",
        tables: ["companies", "people", "deals"],
        title: "Sales",
      },
    ],
  },
  description:
    "The Sales sample: a database of companies, people and deals to try dataembed on, rebuilt every day.",
  icon: "layout-template",
  id: "crm-starter",
  name: "Sales sample",
  tier: "core",
});
