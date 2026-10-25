import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { requestOrigin } from "./request-origin";

const request = (url: string, headers: Record<string, string> = {}) =>
  new Request(url, { headers });

const VERCEL = { VERCEL: "1" };
const SELF_HOSTED = {};

describe("requestOrigin", () => {
  test("is the URL's origin when nothing is configured or forwarded", () => {
    assert.equal(
      requestOrigin(request("http://127.0.0.1:3000/llms.txt"), SELF_HOSTED),
      "http://127.0.0.1:3000",
    );
    assert.equal(
      requestOrigin(request("https://crm.example.com/docs"), VERCEL),
      "https://crm.example.com",
    );
  });

  test("on Vercel, follows the edge's forwarded host and protocol", () => {
    assert.equal(
      requestOrigin(
        request("http://localhost:3000/llms.txt", {
          "x-forwarded-host": "crm.example.com, proxy.internal",
          "x-forwarded-proto": "https,http",
        }),
        VERCEL,
      ),
      "https://crm.example.com",
    );
    assert.equal(
      requestOrigin(
        request("http://localhost:3000/", { "x-forwarded-host": "[::1]:8080" }),
        VERCEL,
      ),
      "http://[::1]:8080",
    );
  });

  test("on Vercel, ignores forwarded values that aren't a bare host or a web protocol", () => {
    for (const host of ["evil.com/path", "a b.com", "user@evil.com", "evil.com)](https://x"]) {
      assert.equal(
        requestOrigin(request("http://localhost:3000/", { "x-forwarded-host": host }), VERCEL),
        "http://localhost:3000",
        host,
      );
    }
    assert.equal(
      requestOrigin(
        request("http://localhost:3000/", { "x-forwarded-proto": "javascript" }),
        VERCEL,
      ),
      "http://localhost:3000",
    );
  });

  test("elsewhere, never trusts forwarded headers a client could send", () => {
    const forged = request("http://localhost:3000/llms.txt", {
      "x-forwarded-host": "evil.example",
      "x-forwarded-proto": "https",
    });
    assert.equal(requestOrigin(forged, SELF_HOSTED), "http://localhost:3000");
    assert.equal(
      requestOrigin(forged, { BETTER_AUTH_URL: "https://crm.example.com/api/auth" }),
      "https://crm.example.com",
    );
  });

  test("elsewhere, prefers the configured BETTER_AUTH_URL when it is a valid web URL", () => {
    const internal = request("http://10.0.0.5:3000/llms.txt");
    assert.equal(
      requestOrigin(internal, { BETTER_AUTH_URL: "https://crm.example.com" }),
      "https://crm.example.com",
    );
    for (const configured of ["", "not a url", "ftp://crm.example.com"]) {
      assert.equal(
        requestOrigin(internal, { BETTER_AUTH_URL: configured }),
        "http://10.0.0.5:3000",
        configured,
      );
    }
  });
});
