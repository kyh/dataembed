import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {
    demos: [
      {
        description:
          "The 314 large power plants being built across the US, who builds each one and how late it runs. From the U.S. Energy Information Administration.",
        icon: "zap",
        id: "power-projects",
        tables: ["developers", "projects", "project_updates"],
        title: "Power projects",
      },
      {
        description:
          "532 requests about New York's streets, trees and parks, with a queue to work through. From NYC Open Data.",
        icon: "map-pin",
        id: "city-requests",
        tables: ["agencies", "requests"],
        title: "City requests",
      },
      {
        description:
          "484 food recalls in the US this year, the firms behind them and 1,247 products. From openFDA.",
        icon: "megaphone",
        id: "food-recalls",
        tables: ["firms", "recalls", "recalled_products"],
        title: "Food recalls",
      },
      {
        description:
          "471 grants to 465 startups, with a board to shortlist them on. From the U.S. National Science Foundation.",
        icon: "lightbulb",
        id: "startup-awards",
        tables: ["companies", "awards"],
        title: "Startup funding",
      },
      {
        description:
          "883 rockets launched to orbit since 2024, by whom and from where. From Jonathan McDowell's launch catalog.",
        icon: "chart-line",
        id: "space-launches",
        tables: ["operators", "sites", "launches"],
        title: "Space launches",
      },
      {
        description:
          "217 economies side by side, and the G20's history since 1960. From the World Bank.",
        icon: "globe",
        id: "world-economy",
        tables: ["countries", "country_years"],
        title: "World economy",
      },
    ],
  },
  description:
    "Public datasets to try dataembed on, each a real database with its template: power plants, city requests, food recalls, startup grants, rocket launches and economies.",
  icon: "layout-template",
  id: "demos",
  name: "Demos",
  tier: "core",
});
