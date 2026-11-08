import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { AGENT_TOKEN_TTL_MS, createAgentTokenCodec, isAgentToken } from "./agent-token";

const key = randomBytes(32);
const codec = createAgentTokenCodec(key);
const subject = { agentSessionId: randomUUID(), organizationId: randomUUID(), userId: "user-1" };
const NOW = Date.UTC(2026, 10, 8, 12);
const invalid = { message: "Invalid agent token.", ok: false };

/** A token with `payload` (raw text) signed with the codec's own key. */
const signed = (payload: string) => {
  const encoded = Buffer.from(payload).toString("base64url");
  return `dea_${encoded}.${createHmac("sha256", key).update(encoded).digest("base64url")}`;
};

describe("agent tokens", () => {
  test("a minted token names its session, person and workspace until it expires", () => {
    const token = codec.mint(subject, NOW);
    assert.ok(isAgentToken(token));
    assert.deepEqual(codec.verify(token, NOW), { ok: true, subject });
    assert.deepEqual(codec.verify(token, NOW + AGENT_TOKEN_TTL_MS - 1000), { ok: true, subject });
    assert.deepEqual(codec.verify(token, NOW + AGENT_TOKEN_TTL_MS), {
      message: "This agent token has expired.",
      ok: false,
    });
  });

  test("a token another key signed, or anyone altered, is invalid", () => {
    const token = codec.mint(subject, NOW);
    assert.deepEqual(createAgentTokenCodec(randomBytes(32)).verify(token, NOW), invalid);
    const [payload = "", signature = ""] = token.slice("dea_".length).split(".");
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8"));
    const otherSession = Buffer.from(JSON.stringify({ ...claims, sid: randomUUID() })).toString(
      "base64url",
    );
    assert.deepEqual(codec.verify(`dea_${otherSession}.${signature}`, NOW), invalid);
    assert.deepEqual(codec.verify(`dea_${payload}.${signature.slice(0, -2)}`, NOW), invalid);
    assert.deepEqual(codec.verify(`${token}.extra`, NOW), invalid);
  });

  test("a malformed token is invalid, whoever signed it", () => {
    for (const token of [
      "",
      "dea_",
      "dea_.",
      "de_not-an-agent-token",
      signed("not json"),
      signed(JSON.stringify({ exp: NOW / 1000 + 60, org: "o", sid: "not-a-uuid", sub: "u" })),
      signed(JSON.stringify({ org: "o", sid: randomUUID(), sub: "u" })),
    ]) {
      assert.deepEqual(codec.verify(token, NOW), invalid, token);
    }
  });
});
