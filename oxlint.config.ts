import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import next from "ultracite/oxlint/next";
import react from "ultracite/oxlint/react";

const nextPackages = ["apps/web/**", "packages/service/**"];

/**
 * The plugin boundary: a plugin reaches the app only through the SDK (PluginContext on the
 * server, the host API in the browser), and imports no other plugin. `boundaries.test.ts` in
 * `@repo/bundled-plugins` adds what a lint can't see (package.json exports, dependencies and
 * versions); a raw `.call` doesn't compile, since the host's oRPC utils have none.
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
              "Use useHost().orpc queries and .mutationOptions(), so the app's query client invalidates what each write declares.",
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

/**
 * eve names a tool after its file, and a built-in tool is replaced only through its own slot
 * (`agent/tools/read_file.ts`), so those names are snake_case. A disable directive can't reach a
 * rule about the file's path.
 */
const eveToolSlots = {
  files: ["apps/web/agent/tools/**"],
  rules: { "unicorn/filename-case": "off" },
};

export default defineConfig({
  extends: [core, react, antiSlop],
  ignorePatterns: [...(core.ignorePatterns ?? []), ".claude", ".codex"],
  // The repo's own rules (`packages/lint`).
  jsPlugins: ["./packages/lint/src/index.ts"],
  // A clean gate: a disable directive that suppresses nothing fails it, and so would a warning.
  options: { denyWarnings: true, reportUnusedDisableDirectives: "error" },
  overrides: [
    pluginBoundary,
    eveToolSlots,
    { files: nextPackages, plugins: next.plugins, rules: next.rules },
  ],
  rules: {
    "dataembed/no-unexplained-effect": "error",
    "dataembed/require-suppression-reason": "error",
    // Sequential awaits in loops are deliberate here (rate-limited source reads, ordered writes).
    "no-await-in-loop": "off",
  },
});
