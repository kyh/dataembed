import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import next from "ultracite/oxlint/next";
import react from "ultracite/oxlint/react";

const nextPackages = ["apps/web/**", "packages/service/**"];

/**
 * The plugin boundary: a plugin reaches the app only through the SDK (PluginContext on the
 * server, the host API in the browser), and imports no other plugin. `boundaries.test.ts` in
 * `@repo/bundled-plugins` adds what a lint can't see (a read's `.call` from a write's).
 */
const pluginBoundary = {
  files: ["plugins/**"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        paths: [
          {
            importNames: ["createORPCClient"],
            message:
              "Use useHost().orpc queries and .mutationOptions(), so mutation-effects.ts applies.",
            name: "@orpc/client",
          },
        ],
        patterns: [
          {
            group: ["@repo/service", "@repo/service/**", "@repo/db", "@repo/db/**"],
            message: "Plugins reach the app only through PluginContext (@repo/plugin-sdk/server).",
          },
          {
            group: [
              "@repo/bundled-plugins",
              "@repo/bundled-plugins/**",
              "@repo/plugin-*",
              "@repo/plugin-*/**",
              "!@repo/plugin-sdk",
              "!@repo/plugin-sdk/**",
            ],
            message: "A plugin imports no other plugin and not the composition root.",
          },
          {
            group: ["@/**"],
            message:
              "Plugin UI uses the host API (useHost, FieldValue, RecordLink…) from @repo/plugin-sdk/app.",
          },
          { group: ["@orpc/client/**"], message: "Use useHost().orpc." },
          {
            group: ["next", "next/**"],
            message: "Use host components (Link, RecordLink) and useHost().navigate.",
          },
        ],
      },
    ],
  },
};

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
    pluginBoundary,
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
