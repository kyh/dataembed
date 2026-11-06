/**
 * The plugin boundary, read from the files themselves (the lint enforces the imports too; this
 * also checks what lint can't see): every plugin package is bundled and exports exactly the entries
 * the composition root lists, depends only on what plugins may use (at the catalog's versions,
 * which the app shares), imports nothing it mustn't, and makes no raw call but the copilot's token
 * read.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { z } from "zod";

import { BUNDLED_APPS } from "./app";
import { BUNDLED_MANIFESTS, IN_APP_PLUGIN_IDS } from "./manifests";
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

const pluginDirs = readdirSync(PLUGINS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted();

const packageOf = (id: string) =>
  packageSchema.parse(
    JSON.parse(readFileSync(new URL(`${id}/package.json`, PLUGINS_DIR), "utf-8")),
  );

/** Every source file of a plugin package, with its text. */
const sourcesOf = (id: string) =>
  readdirSync(new URL(`${id}/src/`, PLUGINS_DIR), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/u.test(entry.name))
    .map((entry) => {
      const path = `${entry.parentPath}/${entry.name}`;
      return { path, text: readFileSync(path, "utf-8") };
    });

/** What a plugin may depend on (§1.1); `react` and `@tanstack/react-query` only as peers. */
const ALLOWED_DEPENDENCIES = new Set([
  "@base-ui/utils",
  "@repo/contract",
  "@repo/datagrid",
  "@repo/plugin-sdk",
  "@repo/ui",
  "ai",
  "cn",
  "lucide-react",
  "zod",
]);
const COPILOT_DEPENDENCIES = new Set(["eve", "streamdown"]);
const ALLOWED_PEERS = new Set(["@tanstack/react-query", "react"]);
const TOOLING = /^(?:@kyh\/tsconfig|@types\/.+|react-dom|tsx|typescript)$/u;

/** Every module a source imports (static, dynamic and type-only). */
const importsOf = (text: string) =>
  [
    ...text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["'](?<specifier>[^"']+)["']/gu),
  ].flatMap((match) => (match.groups?.specifier === undefined ? [] : [match.groups.specifier]));

const isForbiddenImport = (specifier: string) =>
  /^@repo\/(?:service|db|bundled-plugins)(?:\/|$)/u.test(specifier) ||
  (specifier.startsWith("@repo/plugin-") && !/^@repo\/plugin-sdk(?:\/|$)/u.test(specifier)) ||
  specifier.startsWith("@/") ||
  /^next(?:\/|$)/u.test(specifier) ||
  specifier.startsWith("@orpc/client/");

/** The member path before each `.call(` in a source: `host.orpc.agent.token`, `fn`. */
const rawCallsOf = (text: string) =>
  [...text.matchAll(/(?<path>[\w$.]*)\s*\.call\(/gu)].map((match) => match.groups?.path ?? "");

/** The procedures plugin UI may call raw: a read that mustn't be cached (the copilot's token). */
const RAW_CALLS = ["orpc.agent.token"];

/** Whether a raw call is on an allowed procedure, whatever holds `orpc` (`host`, `useHost()`). */
const isAllowedRawCall = (path: string) =>
  RAW_CALLS.some((allowed) => path === allowed || path.endsWith(`.${allowed}`));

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
    for (const id of pluginDirs) {
      assert.equal(packageOf(id).name, `@repo/plugin-${id}`);
    }
  });

  test("each package exports its manifest, and a server or app entry exactly when it is listed", () => {
    const servers = new Map<string, unknown>(Object.entries(BUNDLED_SERVERS));
    const apps = new Map<string, unknown>(Object.entries(BUNDLED_APPS));
    const inApp = new Set<string>(IN_APP_PLUGIN_IDS);
    for (const id of pluginDirs) {
      const { exports } = packageOf(id);
      assert.ok(exports["./manifest"], `${id} exports ./manifest`);
      assert.equal(
        Boolean(exports["./server"]),
        (servers.get(id) ?? null) !== null,
        `${id} ./server`,
      );
      assert.equal(Boolean(exports["./app"]), (apps.get(id) ?? null) !== null, `${id} ./app`);
      assert.ok(!(inApp.has(id) && exports["./app"]), `${id} is bound in apps/web`);
    }
  });

  test("dependencies stay within what plugins may use", () => {
    for (const id of pluginDirs) {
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
    // The copilot's `eve/react` client must speak the protocol of the app's eve server, and the
    // app styles the copilot's `streamdown` (its CSS, Tailwind's scan of its dist).
    for (const id of pluginDirs) {
      const { dependencies, devDependencies, peerDependencies } = packageOf(id);
      const pinned = Object.entries({ ...dependencies, ...devDependencies, ...peerDependencies })
        .filter(([, spec]) => spec !== "catalog:" && !spec.startsWith("workspace:"))
        .map(([name, spec]) => `${name}@${spec}`);
      assert.deepEqual(pinned, [], `${id} versions`);
    }
  });

  test("no plugin source imports the app, the service, the database or another plugin", () => {
    for (const id of pluginDirs) {
      for (const { path, text } of sourcesOf(id)) {
        assert.deepEqual(importsOf(text).filter(isForbiddenImport), [], path);
        assert.equal(/\bcreateORPCClient\b/u.test(text), false, path);
      }
    }
  });

  test("a raw `.call(` is only the copilot's token read", () => {
    for (const id of pluginDirs) {
      for (const { path, text } of sourcesOf(id)) {
        assert.deepEqual(
          rawCallsOf(text).filter((call) => !isAllowedRawCall(call)),
          [],
          path,
        );
      }
    }
  });

  test("the scan finds what it looks for", () => {
    assert.deepEqual(
      importsOf(
        'import { db } from "@repo/db";\nimport type { X } from "@repo/plugin-kanban/manifest";\nconst m = await import("next/link");',
      ).filter(isForbiddenImport),
      ["@repo/db", "@repo/plugin-kanban/manifest", "next/link"],
    );
    assert.equal(isForbiddenImport("@repo/plugin-sdk/app"), false);
    assert.equal(isForbiddenImport("@repo/ui/components/button"), false);
    const calls = rawCallsOf(
      [
        "createThreadTokens((threadId) => host.orpc.agent.token.call({ threadId }, { context: { workspace: host.slug } }));",
        "useHost().orpc.agent.token.call({ threadId });",
        "orpc.agent.token\n  .call({ threadId });",
        "host.orpc.records.list.call({ object });",
        "notorpc.agent.token.call({ threadId });",
        "handler.call(this, event);",
      ].join("\n"),
    );
    assert.deepEqual(calls, [
      "host.orpc.agent.token",
      ".orpc.agent.token",
      "orpc.agent.token",
      "host.orpc.records.list",
      "notorpc.agent.token",
      "handler",
    ]);
    assert.deepEqual(
      calls.filter((call) => !isAllowedRawCall(call)),
      ["host.orpc.records.list", "notorpc.agent.token", "handler"],
    );
  });
});
