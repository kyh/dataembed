import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { z } from "zod";

import { BUNDLED_APPS } from "./app.ts";
import { BUNDLED_MANIFESTS } from "./manifests.ts";
import { BUNDLED_SERVERS } from "./server.ts";

const PLUGINS_DIR = new URL("../../../plugins/", import.meta.url);
const FIELD_TYPES_DIR = new URL("../../field-types/", import.meta.url);

const packageSchema = z.object({
  dependencies: z.record(z.string(), z.string()).default({}),
  devDependencies: z.record(z.string(), z.string()).default({}),
  exports: z.record(z.string(), z.string()),
  name: z.string(),
  peerDependencies: z.record(z.string(), z.string()).default({}),
});

const pluginDirs = readdirSync(PLUGINS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted();

const packageIn = (dir: URL) =>
  packageSchema.parse(JSON.parse(readFileSync(new URL("package.json", dir), "utf-8")));

const packageOf = (id: string) => packageIn(new URL(`${id}/`, PLUGINS_DIR));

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
const ALLOWED_PEERS = new Set(["@tanstack/react-query", "react"]);
const TOOLING = /^(?:@kyh\/tsconfig|@types\/.+|react-dom|tsx|typescript)$/u;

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

  test("each package exports its manifest, and a server or app entry exactly when it is listed", () => {
    const servers = new Map<string, unknown>(Object.entries(BUNDLED_SERVERS));
    const apps = new Map<string, unknown>(Object.entries(BUNDLED_APPS));

    for (const id of pluginDirs) {
      const { exports } = packageOf(id);
      assert.ok((exports["./manifest"] ?? "") !== "", `${id} exports ./manifest`);
      assert.equal(
        Boolean(exports["./server"]),
        (servers.get(id) ?? null) !== null,
        `${id} ./server`,
      );
      assert.equal(Boolean(exports["./app"]), (apps.get(id) ?? null) !== null, `${id} ./app`);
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
        Object.keys(devDependencies).filter((name) => !TOOLING.test(name)),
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
