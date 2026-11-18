import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NextRequest } from "next/server";

import * as route from "./route";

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
  test("refuses a POST whose Origin is another origin, even a same-site one", async () => {
    const response = await post({ origin: "http://localhost:3398" });

    assert.strictEqual(response.status, 403);
  });

  test("refuses a cross-site POST too, whatever the content type", async () => {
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

  test("allows a POST with no Origin at all", async () => {
    const response = await post({});

    assert.strictEqual(response.status, 401);
    assert.match(await response.text(), /UNAUTHORIZED/u);
  });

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
