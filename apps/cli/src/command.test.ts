import assert from "node:assert/strict";
import { test } from "node:test";

import { requestFor } from "./command.ts";

const env = {
  DATAEMBED_URL: "https://example.com",
  DATAEMBED_WORKSPACE: "one",
  DATAEMBED_API_KEY: "test-key",
};

test("a plugin preview is the same authenticated operation as a script's", async () => {
  const request = requestFor("plugins.preview", '{"manifest":{"id":"ws-sales"}}', env);
  assert.equal(request.url, "https://example.com/api/v1/plugins/preview");
  assert.equal(request.method, "POST");
  assert.equal(request.headers.get("authorization"), "Bearer test-key");
  assert.equal(request.redirect, "error");
  assert.deepEqual(await request.json(), { workspace: "one", manifest: { id: "ws-sales" } });
});

test("rejects person-only operations, workspace switches and remote plaintext before sending a key", () => {
  assert.throws(() => requestFor("threads.sendMessage", "{}", env), /Unknown/u);
  assert.throws(() => requestFor("plugins.create", '{"workspace":"two"}', env), /workspace/u);
  assert.throws(
    () => requestFor("plugins.list", "{}", { ...env, DATAEMBED_URL: "http://example.com" }),
    /HTTPS/u,
  );
});
