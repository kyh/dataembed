import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "agents",
  contributes: {
    panels: [
      {
        default: { order: 10 },
        description:
          "Threads with the copilot about this workspace, from the bar at the bottom of every page.",
        icon: "sparkles",
        id: "dock",
        place: "bar",
        title: "Copilot",
      },
    ],
  },
  description:
    "Ask the agent about the workspace, or have it make changes, from the bar at the bottom of every page.",
  icon: "sparkles",
  id: "copilot",
  name: "Copilot",
  requiresAi: true,
  tier: "default",
});
