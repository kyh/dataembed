import { definePluginManifest } from "@repo/plugin-sdk/manifest";

/** Longest instruction text a workspace can save. */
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
      maxLength: MAX_INSTRUCTIONS_LENGTH,
      placeholder: "Deals are in USD. Call companies by their legal name. Never delete records.",
      type: "text",
    },
  },
});
