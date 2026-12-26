import { defineConfig } from "oxfmt";

export default defineConfig({
  // Written by `pnpm refresh` in plugins/demos, a record per line.
  ignorePatterns: ["plugins/demos/src/*/data.json"],
  sortImports: {
    groups: [
      "side_effect",
      "builtin",
      "external",
      "internal",
      ["parent", "sibling", "index"],
      "side_effect_style",
      "style",
      "unknown",
    ],
  },
});
