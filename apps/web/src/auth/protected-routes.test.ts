import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PUBLIC_DEMO_PATH, WORKSPACE_SLUG_SOURCE } from "@repo/contract/workspace/workspace-paths";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server.js";
import { NextRequest } from "next/server.js";
import { z } from "zod";

import { config, proxy } from "#/proxy.ts";

import { isProtectedPath } from "./protected-routes.ts";

const redirectOf = (path: string) =>
  proxy(new NextRequest(`http://localhost${path}`)).headers.get("location");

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
    assert.equal(isProtectedPath("/acme"), false);
    assert.equal(isProtectedPath("/Acme-K3X9Q0"), false);
  });

  it("spells a workspace slug in the proxy matcher as the contract does", () => {
    const literals = new Set(
      config.matcher.flatMap((entry) => {
        const literal = z.string().safeParse(entry);

        return literal.success ? [literal.data] : [];
      }),
    );

    const workspace = `/:workspace(${WORKSPACE_SLUG_SOURCE})/:path*`;
    assert.ok(literals.has(workspace), `matcher misses ${workspace}`);
  });

  it("runs the proxy on every protected path, the pages at their roots included", () => {
    for (const url of [
      "/workspaces",
      "/workspaces/new",
      "/acme-k3x9q0",
      "/acme-k3x9q0/objects/companies/0b7c",
      "/acme-k3x9q0/settings/members",
    ]) {
      assert.equal(unstable_doesMiddlewareMatch({ config, url }), true, url);
    }

    for (const url of ["/", "/docs/getting-started", "/auth/login", "/workspacesx", "/acme"]) {
      assert.equal(unstable_doesMiddlewareMatch({ config, url }), false, url);
    }
  });

  it("negotiates markdown for pages, never for the files with one representation", () => {
    const headers = { accept: "text/markdown" };

    for (const url of ["/", "/docs/getting-started", "/about"]) {
      assert.equal(unstable_doesMiddlewareMatch({ config, headers, url }), true, url);
    }

    for (const url of [
      "/favicon.ico",
      "/icon.svg",
      "/apple-icon.png",
      "/manifest.webmanifest",
      "/favicon/web-app-manifest-192x192.png",
      "/robots.txt",
      "/opengraph-image",
      "/api/orpc/workspaces/list",
    ]) {
      assert.equal(unstable_doesMiddlewareMatch({ config, headers, url }), false, url);
    }
  });

  it("sends signed-out visitors to login with an encoded next, none for the app's entry", () => {
    assert.equal(
      redirectOf("/acme-k3x9q0/objects/deals"),
      "http://localhost/auth/login?next=%2Facme-k3x9q0%2Fobjects%2Fdeals",
    );
    assert.equal(redirectOf("/workspaces"), "http://localhost/auth/login");
  });

  it("opens the public demo with no session, and no other workspace", () => {
    assert.equal(redirectOf(PUBLIC_DEMO_PATH), null);
    assert.equal(redirectOf("/demo-public"), null);
    assert.notEqual(redirectOf("/demo-staged"), null);
  });

  it("keeps a shared link's query in next, so sign-in lands on the view or tab it names", () => {
    assert.equal(
      redirectOf("/acme-k3x9q0/objects/deals?view=v1"),
      "http://localhost/auth/login?next=%2Facme-k3x9q0%2Fobjects%2Fdeals%3Fview%3Dv1",
    );
  });
});
