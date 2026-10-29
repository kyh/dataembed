import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import next from "ultracite/oxlint/next";
import react from "ultracite/oxlint/react";

const nextPackages = ["apps/web/**", "packages/service/**"];

export default defineConfig({
  extends: [core, react, antiSlop],
  ignorePatterns: [...(core.ignorePatterns ?? []), ".eve", ".workflow-data", ".claude", ".codex"],
  // A clean gate: a disable directive that suppresses nothing fails it, and so would a warning.
  options: { denyWarnings: true, reportUnusedDisableDirectives: "error" },
  overrides: [{ files: nextPackages, plugins: next.plugins, rules: next.rules }],
  rules: {
    // Sequential awaits in loops are deliberate here (rate-limited source reads, ordered writes).
    "no-await-in-loop": "off",
  },
});
