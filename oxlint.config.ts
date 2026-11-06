import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import next from "ultracite/oxlint/next";
import react from "ultracite/oxlint/react";

const nextPackages = ["apps/web/**", "packages/service/**"];

/** What a data-source kind module may not reach for itself (it opens sources through its engine). */
const KIND_FENCED_MODULES = [
  "node:net",
  "node:tls",
  "node:dns",
  "node:dns/promises",
  "node:http",
  "node:https",
  "undici",
  "postgres",
];

export default defineConfig({
  extends: [core, react, antiSlop],
  ignorePatterns: [...(core.ignorePatterns ?? []), ".eve", ".workflow-data", ".claude", ".codex"],
  // A clean gate: a disable directive that suppresses nothing fails it, and so would a warning.
  options: { denyWarnings: true, reportUnusedDisableDirectives: "error" },
  overrides: [
    { files: nextPackages, plugins: next.plugins, rules: next.rules },
    {
      // The kinds fence: a kind's server opens connections through its engine's module
      // (`datasource/postgres/open.ts`, the pool cache: host checks, TLS, pinning), never its own.
      files: ["packages/service/src/datasource/kinds/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: KIND_FENCED_MODULES.map((name) => ({
              message:
                "A kind opens its sources through its engine module (datasource/postgres/open.ts).",
              name,
            })),
          },
        ],
      },
    },
  ],
  rules: {
    // Sequential awaits in loops are deliberate here (rate-limited source reads, ordered writes).
    "no-await-in-loop": "off",
  },
});
