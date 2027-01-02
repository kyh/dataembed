import outtrue from "outtrue/configs/strict.json" with { type: "json" };
import type { OxlintOverride } from "oxlint";
import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import landmines from "ultracite/oxlint/landmines";
import next from "ultracite/oxlint/next";
import react from "ultracite/oxlint/react";

const outtrueRules = Object.fromEntries(
  Object.keys(outtrue.rules).map((rule) => [rule, "error" as const]),
);

const nextPackages = ["apps/web/**", "packages/service/**"];

const pluginApiBoundary = {
  files: ["plugins/**", "packages/field-types/**"],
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
            message:
              "Plugin API code reaches the app only through PluginContext (@repo/plugin-sdk/server).",
          },
          {
            group: [
              "@repo/bundled-plugins",
              "@repo/bundled-plugins/**",
              "@repo/field-types",
              "@repo/field-types/**",
              "@repo/plugin-*",
              "@repo/plugin-*/**",
              "!@repo/plugin-sdk",
              "!@repo/plugin-sdk/**",
            ],
            message:
              "Plugin API code imports no plugin, not core's field types and not the composition root.",
          },
          {
            group: ["#/**"],
            message:
              "Plugin API UI takes the host's hooks and components (useHost, FieldValue, RecordLink…) from @repo/plugin-sdk/app.",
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
} satisfies OxlintOverride;

const noDatabase = {
  group: ["@repo/db", "@repo/db/**"],
  message: "Only @repo/service talks to our Postgres. Go through an oRPC procedure.",
};

const noService = {
  group: ["@repo/service", "@repo/service/**"],
  message: "@repo/service is server code. Type against @repo/contract.",
};

const noNode = {
  group: ["node:*"],
  message: "@repo/contract ships to browsers. Node built-ins belong in @repo/service.",
};

const packageWalls = [
  {
    excludeFiles: ["**/*.test.ts"],
    files: ["apps/web/**"],
    rules: { "no-restricted-imports": ["error", { patterns: [noDatabase] }] },
  },
  {
    files: [
      "apps/bridge/**",
      "apps/desktop/**",
      "packages/{bundled-plugins,contract,datagrid,plugin-sdk,ui}/**",
    ],
    rules: { "no-restricted-imports": ["error", { patterns: [noDatabase, noService] }] },
  },
  {
    excludeFiles: ["**/*.test.ts"],
    files: ["packages/contract/src/**"],
    rules: { "no-restricted-imports": ["error", { patterns: [noDatabase, noService, noNode] }] },
  },
] satisfies OxlintOverride[];

const eveToolSlots = {
  files: ["apps/web/agent/tools/**"],
  rules: { "unicorn/filename-case": "off" },
} satisfies OxlintOverride;

export default defineConfig({
  extends: [core, react, antiSlop, landmines],
  ignorePatterns: [...(core.ignorePatterns ?? []), ".agents", ".claude", ".codex"],
  jsPlugins: [...landmines.jsPlugins, ...outtrue.jsPlugins, "./packages/lint/src/index.ts"],
  settings: {
    outtrue: {
      alias: { "#/": "src/", "@repo/ui/components/": "../../packages/ui/src/components/" },
      primitives: ["@repo/ui/components/", "src/components"],
    },
  },
  options: { denyWarnings: true, reportUnusedDisableDirectives: "error", typeAware: true },
  overrides: [
    {
      files: ["apps/**", "packages/**"],
      rules: {
        ...outtrueRules,
        "outtrue/index-in-sync": "off",
        "outtrue/layout-only-classname": [
          "error",
          {
            allow: ["^capitalize$", "^cursor-"],
            allowFor: {
              Logo: ["^bg-", "^rounded-", "^text-"],
              Skeleton: ["^rounded", "^text-"],
              Spinner: ["^text-"],
            },
          },
        ],
        "outtrue/logical-properties": "off",
        "outtrue/text-contrast": ["error", { level: "AA" }],
      },
    },
    { files: ["**/env.ts"], rules: { "node/no-process-env": "off" } },
    pluginApiBoundary,
    ...packageWalls,
    eveToolSlots,
    { files: ["packages/db/src/**"], rules: { "dataembed/rls-tables": "error" } },
    { files: nextPackages, plugins: next.plugins, rules: next.rules },
    {
      files: ["packages/ui/**"],
      rules: {
        "outtrue/layout-only-classname": "off",
        "outtrue/no-important": ["error", { allow: ["^top-1/2!$"] }],
        "outtrue/no-reach-in-selectors": "off",
        "outtrue/wrapped-libraries": "off",
      },
    },
  ],
  rules: {
    "dataembed/no-auth-fetch-options": "error",
    "dataembed/no-server-actions": "error",
    "dataembed/no-unexplained-effect": "error",
    "dataembed/require-suppression-reason": "error",
    "import/extensions": ["error", "always", { checkTypeImports: true, ignorePackages: true }],
    "landmines/no-fixed-sleep": [
      "error",
      {
        allow: {
          "apps/web/src/plugin-host/frame/frame-bridge-host.test.ts": 10,
          "packages/service/src/postgres/driver-patch.test.ts": 1,
          "packages/service/src/testing/pg-proxy.test.ts": 3,
        },
      },
    ],
    "landmines/no-flake-masking": [
      "error",
      {
        allow: {
          "packages/contract/src/plugin/frame-bridge.test.ts": 1,
          "packages/service/src/mcp/server.test.ts": 1,
        },
      },
    ],
    "node/no-process-env": "error",
    "typescript/no-floating-promises": [
      "error",
      {
        allowForKnownSafeCalls: [
          { from: "package", name: ["describe", "it", "suite", "test"], package: "node:test" },
        ],
      },
    ],
    "sort-imports": ["error", { ignoreCase: true, ignoreDeclarationSort: true }],
    "typescript/switch-exhaustiveness-check": [
      "error",
      { considerDefaultExhaustiveForUnions: true },
    ],
    "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
  },
});
