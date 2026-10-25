import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";

import { config } from "@/proxy";

import { isProtectedPath, loginPathFor, PROTECTED_PATHS } from "./protected-routes";

describe("protected routes", () => {
  it("gates the app pages and everything below them", () => {
    assert.equal(isProtectedPath("/home"), true);
    assert.equal(isProtectedPath("/objects"), true);
    assert.equal(isProtectedPath("/objects/companies"), true);
    assert.equal(isProtectedPath("/objects/companies/0b7c"), true);
    assert.equal(isProtectedPath("/settings"), true);
    assert.equal(isProtectedPath("/settings/data-sources/x"), true);
  });

  it("leaves public pages and look-alike prefixes alone", () => {
    assert.equal(isProtectedPath("/"), false);
    assert.equal(isProtectedPath("/docs"), false);
    assert.equal(isProtectedPath("/auth/login"), false);
    assert.equal(isProtectedPath("/homepage"), false);
    assert.equal(isProtectedPath("/settingsx"), false);
  });

  it("names every protected path in the proxy matcher, with and without a subpath", () => {
    const literals = new Set(
      config.matcher.flatMap((entry) => {
        const literal = z.string().safeParse(entry);
        return literal.success ? [literal.data] : [];
      }),
    );
    for (const path of PROTECTED_PATHS) {
      assert.ok(literals.has(path), `matcher misses ${path}`);
      if (path !== "/home") {
        assert.ok(literals.has(`${path}/:path*`), `matcher misses ${path}/:path*`);
      }
    }
  });

  it("sends signed-out visitors to login with an encoded next", () => {
    assert.equal(loginPathFor("/objects/deals"), "/auth/login?next=%2Fobjects%2Fdeals");
  });
});
