import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NextRequest } from "next/server";

import * as route from "./route";

/**
 * Transport posture lives in handler config that typecheck cannot see: the
 * origin guard, the handler refusing GET, and the absence of CORS headers.
 * `SameSite=Lax` on the session cookie covers only the cross-SITE half — a
 * same-site cross-origin page still gets the cookie attached — so the origin
 * check is what stands between a sibling subdomain and an authenticated
 * mutation, and nothing else in the gate would notice it going away.
 */

const url = "http://localhost:3000/api/orpc/records/list";

const post = (headers: Record<string, string>) =>
  route.POST(
    new NextRequest(url, {
      body: JSON.stringify({ json: { limit: 50, object: "companies" } }),
      headers: { "content-type": "application/json", ...headers },
      method: "POST",
    }),
  );

describe("rpc endpoint", () => {
  // Same SITE, different ORIGIN: `SameSite=Lax` attaches the session cookie to a
  // form POST from another port here, and from any sibling subdomain of the
  // deploy's registrable domain in production. Only the origin check refuses it.
  test("refuses a POST whose Origin is another origin, even a same-site one", async () => {
    const response = await post({ origin: "http://localhost:3398" });

    assert.strictEqual(response.status, 403);
  });

  test("refuses a cross-site POST too, whatever the content type", async () => {
    // A cross-site form can send multipart with no preflight, so nothing below
    // the transport would have stopped it either.
    const body = new FormData();
    body.set("json", JSON.stringify({ limit: 50, object: "companies" }));
    const response = await route.POST(
      new NextRequest(url, { body, headers: { origin: "https://evil.example" }, method: "POST" }),
    );

    assert.strictEqual(response.status, 403);
  });

  test("allows a POST whose Origin is the app itself", async () => {
    const response = await post({ origin: "http://localhost:3000" });

    assert.strictEqual(response.status, 401);
    assert.match(await response.text(), /UNAUTHORIZED/u);
  });

  // A non-browser caller sends no Origin and authenticates by an explicit
  // header, so there is no ambient cookie for another page to forge a call with.
  test("allows a POST with no Origin at all", async () => {
    const response = await post({});

    assert.strictEqual(response.status, 401);
    assert.match(await response.text(), /UNAUTHORIZED/u);
  });

  // API keys are held to a request limit on /api/v1 and /api/mcp; this route would skip it.
  test("refuses a bearer credential, an API key included, before looking it up", async () => {
    const response = await post({ authorization: "Bearer de_0123456789abcdef" });

    assert.strictEqual(response.status, 401);
    assert.match(await response.text(), /\/api\/v1/u);
  });

  test("refuses GET, the one method a cookie-bearing navigation can reach", async () => {
    const response = await route.GET(new NextRequest(url, { method: "GET" }));

    assert.strictEqual(response.status, 404);
  });

  test("serves no CORS headers", async () => {
    const response = await post({});
    const allowed = [...response.headers].filter(([name]) => name.startsWith("access-control"));

    assert.deepStrictEqual(allowed, []);
  });

  test("exports no OPTIONS handler", () => {
    assert.ok(!("OPTIONS" in route));
  });
});
