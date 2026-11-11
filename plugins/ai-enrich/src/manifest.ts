import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "ai",
  description:
    "AI fill: write a prompt once and the agent fills a field for every record, citing its sources.",
  icon: "sparkles",
  id: "ai-enrich",
  name: "AI fields",
  requiresAi: true,
  tier: "default",
});
