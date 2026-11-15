import { definePluginManifest } from "@repo/plugin-sdk/manifest";

/** Field types aren't a contribution: the host reads them from `./field-types` and `./bindings`. */
export const manifest = definePluginManifest({
  category: "data",
  description:
    "The kinds of field every object's records hold: text, numbers, dates, selects, references and more.",
  icon: "shapes",
  id: "core-fields",
  name: "Field types",
  tier: "core",
});
