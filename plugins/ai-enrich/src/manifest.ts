import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "ai",
  defaultEnabled: true,
  description:
    "AI attributes: write a prompt once and the workspace model fills a value for every record, with the evidence and sources it used.",
  icon: "sparkles",
  id: "ai-enrich",
  name: "AI attributes",
  requiresAi: true,
  secrets: {},
  settings: {},
});

export default manifest;
