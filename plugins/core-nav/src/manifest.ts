import { slugSchema } from "@repo/contract/object/object-schema";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

export const objectsOptions = z.object({
  hidden: z.array(slugSchema).max(500).default([]).meta({
    description: "Object slugs left out of the sidebar",
    title: "Hidden objects",
  }),
});

export type ObjectsOptions = z.output<typeof objectsOptions>;

export const manifest = definePluginManifest({
  category: "views",
  contributes: {
    panels: [
      {
        default: { order: 10 },
        description: "A link to the workspace's home page, in the rail.",
        icon: "house",
        id: "home",
        membersOnly: true,
        place: "rail",
        title: "Home",
      },
      {
        default: { order: 20 },
        description:
          "A sidebar linking each object's records, in the workspace's order (options.hidden leaves some out).",
        icon: "layers",
        id: "objects",
        options: objectsOptions,
        place: "sidebar",
        title: "Objects",
      },
      {
        default: { order: 22 },
        description:
          "A sidebar linking the pages the workspace's plugins add, but those that open on one record, with New page to ask the copilot for one.",
        icon: "layout-template",
        id: "pages",
        place: "sidebar",
        title: "Pages",
      },
      {
        default: { order: 25 },
        description:
          "A sidebar for the SQL console: a new query, the schema diagram and the saved queries.",
        icon: "square-terminal",
        id: "query",
        membersOnly: true,
        place: "sidebar",
        title: "SQL",
      },
      {
        default: { order: 30 },
        description:
          "A sidebar listing the settings pages; it opens by itself on them (the settings pages keep tabs when it's hidden).",
        icon: "settings",
        id: "settings",
        membersOnly: true,
        place: "sidebar",
        title: "Settings",
      },
    ],
  },
  description: "The workspace's rail and sidebars: home, the objects, pages, SQL and settings.",
  icon: "panel-left",
  id: "core-nav",
  name: "Rail and sidebars",
  tier: "core",
});
