import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";

import { WORKSPACE_SLUG_SOURCE } from "@repo/contract/workspace/workspace-paths";
import { config } from "@/proxy";

import { isProtectedPath, loginPathFor } from "./protected-routes";

describe("protected routes", () => {
  it("gates the app's entry and every page of a workspace", () => {
    assert.equal(isProtectedPath("/workspaces"), true);
    assert.equal(isProtectedPath("/workspaces/new"), true);
    assert.equal(isProtectedPath("/acme-k3x9q0"), true);
    assert.equal(isProtectedPath("/acme-k3x9q0/objects"), true);
    assert.equal(isProtectedPath("/acme-k3x9q0/objects/companies/0b7c"), true);
    assert.equal(isProtectedPath("/acme-k3x9q0/settings/data-sources/x"), true);
  });

  it("leaves public pages and look-alike paths alone", () => {
    assert.equal(isProtectedPath("/"), false);
    assert.equal(isProtectedPath("/docs"), false);
    assert.equal(isProtectedPath("/docs/getting-started"), false);
    assert.equal(isProtectedPath("/auth/login"), false);
    assert.equal(isProtectedPath("/invite/abc"), false);
    assert.equal(isProtectedPath("/workspacesx"), false);
    // Not a slug's shape: no workspace has it.
    assert.equal(isProtectedPath("/acme"), false);
    assert.equal(isProtectedPath("/Acme-K3X9Q0"), false);
  });

  it("names every protected path in the proxy matcher, with and without a subpath", () => {
    const literals = new Set(
      config.matcher.flatMap((entry) => {
        const literal = z.string().safeParse(entry);
        return literal.success ? [literal.data] : [];
      }),
    );
    const workspace = `/:workspace(${WORKSPACE_SLUG_SOURCE})`;
    for (const path of ["/workspaces", workspace]) {
      assert.ok(literals.has(path), `matcher misses ${path}`);
      assert.ok(literals.has(`${path}/:path*`), `matcher misses ${path}/:path*`);
    }
  });

  it("sends signed-out visitors to login with an encoded next", () => {
    assert.equal(
      loginPathFor("/acme-k3x9q0/objects/deals"),
      "/auth/login?next=%2Facme-k3x9q0%2Fobjects%2Fdeals",
    );
  });
});
