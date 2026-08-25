import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NextRequest } from "next/server";

import * as route from "./route";

/**
 * Transport posture lives in handler config that typecheck cannot see. Cross-site
 * safety here rests on the session cookie being SameSite=Lax, which holds only
 * while this route stays credential-free to foreign origins: adding CORS headers
 * or an OPTIONS handler would hand a cross-origin page authenticated access.
 */

const url = "http://localhost:3000/api/orpc/search/listSessions";

describe("rpc endpoint", () => {
  test("runs a cross-site POST unauthenticated instead of authenticating it", async () => {
    // A cross-site form can send multipart with no preflight, so v2 executes it.
    // That is safe only because the session cookie never rides along: 401, not 200.
    const body = new FormData();
    body.set("json", JSON.stringify({ limit: 50 }));
    const response = await route.POST(
      new NextRequest(url, { method: "POST", headers: { origin: "https://evil.example" }, body }),
    );

    assert.strictEqual(response.status, 401);
    assert.match(await response.text(), /UNAUTHORIZED/);
  });

  test("refuses GET, the one method a cookie-bearing navigation can reach", async () => {
    const response = await route.GET(new NextRequest(url, { method: "GET" }));
    assert.strictEqual(response.status, 404);
  });

  test("serves no CORS headers", async () => {
    const response = await route.POST(
      new NextRequest(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: { limit: 50 } }),
      }),
    );
    const allowed = [...response.headers].filter(([name]) => name.startsWith("access-control"));
    assert.deepStrictEqual(allowed, []);
  });

  test("exports no OPTIONS handler", () => {
    assert.ok(!("OPTIONS" in route));
  });
});
