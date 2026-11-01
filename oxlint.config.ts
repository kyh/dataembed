import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import next from "ultracite/oxlint/next";
import react from "ultracite/oxlint/react";

const nextPackages = ["apps/web/**", "packages/service/**"];

export default defineConfig({
  extends: [core, react, antiSlop],
  ignorePatterns: [...(core.ignorePatterns ?? []), ".eve", ".workflow-data", ".claude", ".codex"],
  overrides: [
    { files: nextPackages, plugins: next.plugins, rules: next.rules },
    {
      // eve resolves tool names from these filenames; renaming one renames the tool.
      files: ["apps/web/agent/tools/**"],
      rules: { "unicorn/filename-case": ["error", { case: "snakeCase" }] },
    },
  ],
  rules: {
    // Keep established code style when upgrading the preset; avoid unrelated rewrites.
    "anti-slop/no-array-filter-map": "off",
    "anti-slop/require-readable-spacing": "off",
    // Sequential awaits in loops are deliberate here (rate-limited source reads, ordered writes).
    "no-await-in-loop": "off",
  },
});
