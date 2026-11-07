import { definePluginManifest } from "@repo/plugin-sdk/manifest";

/**
 * The built-in copilot: a conversation docked in the side panel (`shell.aside`) of every page,
 * opened from the page header or ⌘J. The agent itself (eve) runs in the web app (`apps/web/agent`);
 * this plugin is its UI, and turning it off closes the copilot for the workspace.
 */
export const manifest = definePluginManifest({
  category: "agents",
  contributes: {
    panels: [
      {
        default: { order: 10 },
        description:
          "A conversation with the copilot about this workspace, beside every page; it asks before it changes anything.",
        icon: "sparkles",
        id: "dock",
        slot: "shell.aside",
        title: "Copilot",
      },
    ],
  },
  description:
    "The built-in copilot: ask about and change the workspace in a conversation docked beside every page.",
  icon: "sparkles",
  id: "copilot",
  name: "Copilot",
  requiresAi: true,
  requiresEve: true,
  tier: "default",
});
