import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";

import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";

/**
 * Every slug ends in a hyphen and six characters (`isWorkspaceSlug`), which no top-level route
 * does, so no reserved list is needed. Pinned by reading routes from disk as Next does.
 */

const APP_DIR = import.meta.dirname;
const PUBLIC_DIR = fileURLToPath(new URL("../../public", import.meta.url));

/** Files in a route folder that are no route of their own. */
const NOT_ROUTES = new Set([
  "default",
  "error",
  "global-error",
  "layout",
  "loading",
  "not-found",
  "page",
  "template",
]);

const isRouteGroup = (name: string) => /^\(.+\)$/u.test(name);

const isPrivate = (name: string) => name.startsWith("_");

interface FirstSegments {
  dynamic: string[];
  static: string[];
}

const firstSegmentsIn = (dir: string): FirstSegments => {
  const found: FirstSegments = { dynamic: [], static: [] };
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const { name } = entry;
    if (entry.isDirectory()) {
      if (isRouteGroup(name)) {
        const inner = firstSegmentsIn(path.join(dir, name));
        found.dynamic.push(...inner.dynamic);
        found.static.push(...inner.static);
      } else if (name.startsWith("[")) {
        found.dynamic.push(name);
      } else if (!isPrivate(name)) {
        found.static.push(name);
      }
    } else {
      // A metadata route (`opengraph-image.tsx`, `sitemap.ts`) is served at its name.
      const base = name.replace(/\.[^.]+$/u, "");
      if (!NOT_ROUTES.has(base) && !name.includes(".test.") && !name.endsWith(".css")) {
        found.static.push(base);
      }
    }
  }
  return found;
};

/** What Next and Vercel serve at the top themselves. */
const FRAMEWORK_SEGMENTS = ["_next", "_vercel", "sitemap.xml"];

describe("the app's top-level segments", () => {
  const app = firstSegmentsIn(APP_DIR);
  const publicFiles = readdirSync(PUBLIC_DIR);
  const segments = [...app.static, ...publicFiles, ...FRAMEWORK_SEGMENTS];

  test("are read from the routes", () => {
    for (const expected of ["api", "auth", "docs", "invite", "oauth", "og", "workspaces"]) {
      assert.ok(segments.includes(expected), expected);
    }
    assert.ok(segments.includes(".well-known"));
    assert.ok(segments.includes("favicon"));
  });

  test("the one dynamic first segment is a workspace's slug", () => {
    assert.deepEqual(app.dynamic, ["[workspace]"]);
  });

  test("none has a workspace slug's shape", () => {
    for (const segment of segments) {
      assert.equal(isWorkspaceSlug(segment), false, segment);
    }
  });
});
