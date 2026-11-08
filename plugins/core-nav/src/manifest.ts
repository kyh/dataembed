import { slugSchema } from "@repo/contract/object/object-schema";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

/**
 * The sidebar's objects: which to leave out, by slug: slugs never change, so people and agents
 * write the same value, and a deleted object's entry is harmless.
 */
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
        description: "A link to the workspace's home page.",
        icon: "house",
        id: "home",
        slot: "shell.sidebar",
        title: "Home",
      },
      {
        default: { order: 20 },
        description:
          "A link to each object's records, in the workspace's order (options.hidden leaves some out).",
        icon: "layers",
        id: "objects",
        options: objectsOptions,
        slot: "shell.sidebar",
        title: "Objects",
      },
      {
        default: { order: 25 },
        description:
          "A link to the SQL console: read-only queries against the workspace's data sources.",
        icon: "square-terminal",
        id: "query",
        slot: "shell.sidebar",
        title: "SQL console",
      },
      {
        default: { order: 30 },
        description:
          "Links to the workspace's settings pages (the user menu keeps a Settings link when this is hidden).",
        icon: "settings",
        id: "settings",
        slot: "shell.sidebar",
        title: "Settings",
      },
    ],
  },
  description: "The workspace's sidebar: home, the objects, the SQL console and settings.",
  icon: "panel-left",
  id: "core-nav",
  name: "Sidebar",
  tier: "core",
});
