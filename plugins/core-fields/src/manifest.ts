import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {},
  description:
    "The kinds of field every object's records hold: text, numbers, dates, selects, references and more.",
  icon: "shapes",
  id: "core-fields",
  name: "Field types",
  tier: "core",
});
