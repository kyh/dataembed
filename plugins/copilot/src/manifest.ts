import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "agents",
  contributes: {},
  description:
    "The built-in copilot: ask about and change the workspace in a conversation docked beside every page.",
  icon: "sparkles",
  id: "copilot",
  name: "Copilot",
  requiresAi: true,
  tier: "default",
});
