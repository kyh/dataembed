import { definePluginManifest } from "@repo/plugin-sdk/manifest";

import { AI_ATTRIBUTE_TYPE, AI_ENRICH_ID, AI_FIELD_TYPE, aiConfigSchema } from "./config";

export const manifest = definePluginManifest({
  category: "ai",
  contributes: {
    fieldTypes: [
      {
        cellAction: "run-cells",
        config: aiConfigSchema,
        description:
          "A value the workspace model computes per record from your prompt, optionally reading the record's website.",
        filterVariant: "text",
        icon: "sparkles",
        id: AI_FIELD_TYPE,
        label: "AI",
        storage: "overlay",
      },
    ],
    panels: [
      {
        description:
          "Where the record's AI values came from: the evidence and reasoning the model gave, and the sources it read.",
        icon: "sparkles",
        id: "evidence",
        slot: "record.tabs",
        title: "AI evidence",
        when: { attributeTypes: [AI_ATTRIBUTE_TYPE] },
      },
    ],
  },
  description:
    "AI fields: write a prompt once and the workspace model fills a value for every record, with the evidence and sources it used.",
  icon: "sparkles",
  id: AI_ENRICH_ID,
  name: "AI fields",
  requiresAi: true,
  tier: "default",
});
