import { z } from "zod";

import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import type { SettingsOf } from "@repo/plugin-sdk/manifest";

export const MAX_INSTRUCTIONS_LENGTH = 4000;

export const manifest = definePluginManifest({
  category: "agents",
  description:
    "Give the copilot and connected agents standing notes about this workspace: tone, conventions, what your objects mean.",
  icon: "message-square-text",
  id: "copilot-instructions",
  name: "Copilot instructions",
  settings: z.object({
    instructions: z
      .string()
      .max(MAX_INSTRUCTIONS_LENGTH)
      .default("")
      .meta({
        description: `Given to the copilot in every conversation and to agents connected over MCP, as notes about the workspace. Up to ${MAX_INSTRUCTIONS_LENGTH} characters.`,
        examples: ["Deals are in USD. Call companies by their legal name. Never delete records."],
        title: "Workspace instructions",
      }),
  }),
  tier: "default",
});

export type CopilotInstructionsSettings = SettingsOf<typeof manifest>;
