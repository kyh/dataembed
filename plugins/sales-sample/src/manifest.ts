import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {
    samples: [
      {
        description: "20 companies in 12 countries, 40 people and 30 deals, with a Pipeline board.",
        icon: "layout-template",
        id: "sales",
        tables: ["companies", "people", "deals"],
        title: "Sales",
      },
    ],
  },
  description:
    "The Sales sample: a database of companies, people and deals to try dataembed on, yours to change.",
  icon: "layout-template",
  id: "sales-sample",
  name: "Sales sample",
  tier: "core",
});
