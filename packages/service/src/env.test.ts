import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseEnv } from "./env";

describe("env", () => {
  test("OPERATOR_EMAILS: a lower-cased set, empty when unset, anything not an email refused", () => {
    const operators = parseEnv({ OPERATOR_EMAILS: " Ada@Example.com, bo@example.com ,," });
    assert.deepEqual([...operators.OPERATOR_EMAILS], ["ada@example.com", "bo@example.com"]);
    assert.equal(parseEnv({}).OPERATOR_EMAILS.size, 0);
    assert.equal(parseEnv({ OPERATOR_EMAILS: " " }).OPERATOR_EMAILS.size, 0);
    assert.throws(() => parseEnv({ OPERATOR_EMAILS: "ada@example.com, not-an-email" }));
  });

  test("a blank secret reads as unset, so its feature stays off", () => {
    const blank = parseEnv({ ANTHROPIC_WEBHOOK_SIGNING_KEY: "", CRON_SECRET: "  " });
    assert.equal(blank.CRON_SECRET, undefined);
    assert.equal(blank.ANTHROPIC_WEBHOOK_SIGNING_KEY, undefined);
    assert.equal(parseEnv({ CRON_SECRET: "s3cret" }).CRON_SECRET, "s3cret");
  });

  test("AGENT_MCP_ORIGIN is an origin", () => {
    const { AGENT_MCP_ORIGIN } = parseEnv({ AGENT_MCP_ORIGIN: "https://dev.example.com/api/" });
    assert.equal(AGENT_MCP_ORIGIN, "https://dev.example.com");
  });
});
