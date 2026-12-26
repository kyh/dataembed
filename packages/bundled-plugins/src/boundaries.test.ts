import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { bundleEntries, packageIn, packageOf, pluginDirs } from "./discovery.ts";
import { BUNDLED_MANIFESTS } from "./manifests.ts";
import { BUNDLED_SERVERS } from "./server.ts";

const FIELD_TYPES_DIR = new URL("../../field-types/", import.meta.url);

const pluginApiPackages = [
  ...pluginDirs.map((id) => ({ id, ...packageOf(id) })),
  { id: "field-types", ...packageIn(FIELD_TYPES_DIR) },
];

const ALLOWED_DEPENDENCIES = new Set([
  "@base-ui/utils",
  "@repo/contract",
  "@repo/datagrid",
  "@repo/plugin-sdk",
  "@repo/ui",
  "@tanstack/react-pacer",
  "cn",
  "lucide-react",
  "zod",
]);

const COPILOT_DEPENDENCIES = new Set(["@orpc/client", "streamdown"]);
const DEMOS_REFRESH_TOOLS = new Set(["hyparquet"]);
const ALLOWED_PEERS = new Set(["@tanstack/react-query", "react"]);
const TOOLING = /^(?:@kyh\/tsconfig|@types\/.+|react-dom|typescript)$/u;

describe("plugin boundaries", () => {
  test("every plugin package is bundled, and every bundled manifest is a package", () => {
    const bundled = new Set<string>(BUNDLED_MANIFESTS.map((manifest) => manifest.id));

    assert.deepEqual(
      pluginDirs.filter((id) => !bundled.has(id)),
      [],
    );
    assert.deepEqual(
      [...bundled].filter((id) => !pluginDirs.includes(id)),
      [],
    );

    for (const id of pluginDirs) {
      assert.equal(packageOf(id).name, `@repo/plugin-${id}`);
    }
  });

  test("the browser and server include exactly the entry points packages export", () => {
    for (const entry of ["app", "manifest", "server"] as const) {
      const file = new URL(`${entry}.generated.ts`, import.meta.url);
      assert.equal(readFileSync(file, "utf-8"), bundleEntries(entry), "Run pnpm plugins:sync");
    }
  });

  test("each package exports its manifest, and a server entry exactly when it is listed", () => {
    const servers = new Map<string, unknown>(Object.entries(BUNDLED_SERVERS));

    for (const id of pluginDirs) {
      const { exports } = packageOf(id);
      assert.ok((exports["./manifest"] ?? "") !== "", `${id} exports ./manifest`);
      assert.equal(
        Boolean(exports["./server"]),
        (servers.get(id) ?? null) !== null,
        `${id} ./server`,
      );
    }
  });

  test("dependencies stay within what plugins and core's field types may use", () => {
    for (const { dependencies, devDependencies, id, peerDependencies } of pluginApiPackages) {
      const extra = Object.keys(dependencies).filter(
        (name) =>
          !ALLOWED_DEPENDENCIES.has(name) && !(id === "copilot" && COPILOT_DEPENDENCIES.has(name)),
      );

      assert.deepEqual(extra, [], `${id} dependencies`);
      assert.deepEqual(
        Object.keys(peerDependencies).filter((name) => !ALLOWED_PEERS.has(name)),
        [],
        `${id} peers`,
      );
      assert.deepEqual(
        Object.keys(devDependencies).filter(
          (name) => !TOOLING.test(name) && !(id === "demos" && DEMOS_REFRESH_TOOLS.has(name)),
        ),
        [],
        `${id} devDependencies`,
      );
    }
  });

  test("plugins and core's field types name no version of their own: they share the app's catalog", () => {
    for (const { dependencies, devDependencies, id, peerDependencies } of pluginApiPackages) {
      const pinned = Object.entries({ ...dependencies, ...devDependencies, ...peerDependencies })
        .filter(([, spec]) => spec !== "catalog:" && !spec.startsWith("workspace:"))
        .map(([name, spec]) => `${name}@${spec}`);

      assert.deepEqual(pinned, [], `${id} versions`);
    }
  });
});
