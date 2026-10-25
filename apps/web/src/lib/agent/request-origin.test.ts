import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { requestOrigin } from "./request-origin";

const request = (url: string, headers: Record<string, string> = {}) =>
  new Request(url, { headers });

describe("requestOrigin", () => {
  test("is the URL's origin when nothing is forwarded", () => {
    assert.equal(requestOrigin(request("http://127.0.0.1:3000/llms.txt")), "http://127.0.0.1:3000");
    assert.equal(requestOrigin(request("https://crm.example.com/docs")), "https://crm.example.com");
  });

  test("follows a reverse proxy's forwarded host and protocol", () => {
    assert.equal(
      requestOrigin(
        request("http://localhost:3000/llms.txt", {
          "x-forwarded-host": "crm.example.com, proxy.internal",
          "x-forwarded-proto": "https,http",
        }),
      ),
      "https://crm.example.com",
    );
    assert.equal(
      requestOrigin(request("http://localhost:3000/", { "x-forwarded-host": "[::1]:8080" })),
      "http://[::1]:8080",
    );
  });

  test("ignores forwarded values that aren't a bare host or a web protocol", () => {
    for (const host of ["evil.com/path", "a b.com", "user@evil.com", "evil.com)](https://x"]) {
      assert.equal(
        requestOrigin(request("http://localhost:3000/", { "x-forwarded-host": host })),
        "http://localhost:3000",
        host,
      );
    }
    assert.equal(
      requestOrigin(request("http://localhost:3000/", { "x-forwarded-proto": "javascript" })),
      "http://localhost:3000",
    );
  });
});
