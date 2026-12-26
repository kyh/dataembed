import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "views",
  contributes: {
    panels: [
      {
        default: { order: 10 },
        description: "The workspace's objects and their sizes, each opening its records.",
        icon: "layers",
        id: "objects",
        place: "home",
        title: "Objects",
      },
      {
        default: { order: 20 },
        description:
          "First steps for the viewer's role: setting the workspace up, or finding their way around it.",
        icon: "rocket",
        id: "get-started",
        membersOnly: true,
        place: "home",
        title: "Get started",
      },
      {
        default: { order: 30 },
        description: "The latest record activity: who created, edited, deleted or noted what.",
        icon: "activity",
        id: "activity",
        membersOnly: true,
        place: "home",
        title: "Recent activity",
      },
    ],
  },
  description: "The workspace's home page: its objects, the first steps and recent activity.",
  icon: "house",
  id: "core-home",
  name: "Home",
  tier: "core",
});
