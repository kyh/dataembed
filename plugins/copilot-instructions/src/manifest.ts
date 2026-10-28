import { definePluginManifest } from "@repo/plugin-sdk/manifest";

/** Longest instruction text the copilot receives; longer settings are cut at this length. */
export const MAX_INSTRUCTIONS_LENGTH = 4000;

export const manifest = definePluginManifest({
  category: "agents",
  defaultEnabled: true,
  description:
    "Give the copilot and connected agents standing notes about this workspace: tone, conventions, what your objects mean.",
  icon: "message-square-text",
  id: "copilot-instructions",
  name: "Copilot instructions",
  secrets: {},
  settings: {
    instructions: {
      default: "",
      description: `Given to the copilot in every conversation and to agents connected over MCP, as notes about the workspace. Up to ${MAX_INSTRUCTIONS_LENGTH} characters.`,
      label: "Workspace instructions",
      placeholder: "Deals are in USD. Call companies by their legal name. Never delete records.",
      type: "text",
    },
  },
});

export default manifest;
