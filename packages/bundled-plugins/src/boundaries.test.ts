// Lint fences plugins' imports; this reads what lint can't see: package.json exports, dependencies
// and versions. (A raw `.call` doesn't compile: the host's oRPC utils have none.)
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { z } from "zod";

import { BUNDLED_APPS } from "./app";
import { BUNDLED_MANIFESTS } from "./manifests";
import { BUNDLED_SERVERS } from "./server";

const PLUGINS_DIR = new URL("../../../plugins/", import.meta.url);
const CORE_DIR = new URL("core/", import.meta.url);

const packageSchema = z.object({
  dependencies: z.record(z.string(), z.string()).default({}),
  devDependencies: z.record(z.string(), z.string()).default({}),
  exports: z.record(z.string(), z.string()),
  name: z.string(),
  peerDependencies: z.record(z.string(), z.string()).default({}),
});

const packageDirs = readdirSync(PLUGINS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted();

/** Packages under `plugins/` that aren't plugins: core-fields holds core's field types for the host. */
const LIBRARIES = new Set(["core-fields"]);
const pluginDirs = packageDirs.filter((id) => !LIBRARIES.has(id));

const packageOf = (id: string) =>
  packageSchema.parse(
    JSON.parse(readFileSync(new URL(`${id}/package.json`, PLUGINS_DIR), "utf-8")),
  );

/** What a plugin may depend on; `react` and `@tanstack/react-query` only as peers. */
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
  test("every plugin package is bundled, and every bundled manifest is a package or a core module", () => {
    const bundled = new Set<string>(BUNDLED_MANIFESTS.map((manifest) => manifest.id));
    const coreModules = new Set(
      readdirSync(CORE_DIR)
        .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
        .map((name) => name.replace(/\.ts$/u, "")),
    );
    assert.deepEqual(
      pluginDirs.filter((id) => !bundled.has(id)),
      [],
    );
    assert.deepEqual(
      [...bundled].filter((id) => !pluginDirs.includes(id) && !coreModules.has(id)),
      [],
    );
    for (const id of packageDirs) {
      assert.equal(packageOf(id).name, `@repo/plugin-${id}`);
    }
  });

  test("a library is no plugin: it exports no manifest, server or app entry", () => {
    for (const id of LIBRARIES) {
      assert.ok(!BUNDLED_MANIFESTS.some((manifest) => manifest.id === id), `${id} is not bundled`);
      const { exports } = packageOf(id);
      for (const entry of ["./manifest", "./server", "./app"]) {
        assert.equal(exports[entry], undefined, `${id} ${entry}`);
      }
    }
  });

  test("each package exports its manifest, and a server or app entry exactly when it is listed", () => {
    const servers = new Map<string, unknown>(Object.entries(BUNDLED_SERVERS));
    const apps = new Map<string, unknown>(Object.entries(BUNDLED_APPS));
    for (const id of pluginDirs) {
      const { exports } = packageOf(id);
      assert.ok(exports["./manifest"], `${id} exports ./manifest`);
      assert.equal(
        Boolean(exports["./server"]),
        (servers.get(id) ?? null) !== null,
        `${id} ./server`,
      );
      assert.equal(Boolean(exports["./app"]), (apps.get(id) ?? null) !== null, `${id} ./app`);
    }
  });

  test("dependencies stay within what plugins may use", () => {
    for (const id of packageDirs) {
      const { dependencies, devDependencies, peerDependencies } = packageOf(id);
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

  test("a plugin names no version of its own: the app and every plugin share the catalog's", () => {
    // The app styles the copilot's `streamdown` (its CSS, Tailwind's scan of its dist).
    for (const id of packageDirs) {
      const { dependencies, devDependencies, peerDependencies } = packageOf(id);
      const pinned = Object.entries({ ...dependencies, ...devDependencies, ...peerDependencies })
        .filter(([, spec]) => spec !== "catalog:" && !spec.startsWith("workspace:"))
        .map(([name, spec]) => `${name}@${spec}`);
      assert.deepEqual(pinned, [], `${id} versions`);
    }
  });
});
