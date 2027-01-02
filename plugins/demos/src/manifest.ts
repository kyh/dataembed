import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {
    demos: [
      {
        description:
          "Large power plants being built across the US. Who builds each one and how late it runs, from the U.S. Energy Information Administration.",
        icon: "zap",
        id: "power-projects",
        tables: ["developers", "projects", "project_updates"],
        title: "Power projects",
      },
      {
        description:
          "Requests about New York's streets, trees and parks. A queue to work through, from NYC Open Data.",
        icon: "map-pin",
        id: "city-requests",
        tables: ["agencies", "requests"],
        title: "City requests",
      },
      {
        description:
          "Food recalls in the US over the last year. The firms behind them and every product, from openFDA.",
        icon: "megaphone",
        id: "food-recalls",
        tables: ["firms", "recalls", "recalled_products"],
        title: "Food recalls",
      },
      {
        description:
          "Research grants to startups. A board to shortlist them on, from the U.S. National Science Foundation.",
        icon: "lightbulb",
        id: "startup-awards",
        tables: ["companies", "awards"],
        title: "Startup funding",
      },
      {
        description:
          "Every rocket sent to orbit in three years. Who launched it and from where, from Jonathan McDowell's launch catalog.",
        icon: "chart-line",
        id: "space-launches",
        tables: ["operators", "sites", "launches"],
        title: "Space launches",
      },
      {
        description:
          "The world's economies side by side. The G20's history since 1960 too, from the World Bank.",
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
