import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {
    demos: [
      {
        description:
          "12 customers and 40 tickets, with a queue board and a page on the queue's health.",
        icon: "ticket",
        id: "support-desk",
        tables: ["customers", "tickets"],
        title: "Support desk",
      },
      {
        description:
          "A coffee shop's 48 orders, 15 customers and 10 products, with a fulfilment board.",
        icon: "package",
        id: "order-ops",
        tables: ["customers", "products", "orders"],
        title: "Order ops",
      },
      {
        description: "20 companies in 12 countries, 40 people and 36 deals, with a Pipeline board.",
        icon: "handshake",
        id: "sales",
        tables: ["companies", "people", "deals"],
        title: "Sales",
      },
      {
        description:
          "A venture fund's 18 startups, their founders and deals, from sourced to invested.",
        icon: "target",
        id: "dealflow",
        tables: ["companies", "founders", "deals"],
        title: "Dealflow",
      },
    ],
  },
  description:
    "Demo databases to try dataembed on, each with its template: a support desk, order ops, a sales pipeline and a fund's dealflow.",
  icon: "layout-template",
  id: "demos",
  name: "Demos",
  tier: "core",
});
