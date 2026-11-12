import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { decodeJwt, SignJWT, UnsecuredJWT } from "jose";

import { createEveTokenCodec, EVE_TOKEN_TTL_SECONDS } from "./eve-token";

const key = randomBytes(32);
const codec = createEveTokenCodec(key);
const NOW = Date.UTC(2026, 10, 11, 12);
const creating = {
  agentSessionId: randomUUID(),
  eveSessionId: null,
  model: "anthropic/claude-opus-5.5",
  organizationId: randomUUID(),
  userId: "user-1",
};
const acting = { ...creating, eveSessionId: "wrun_A" };
const invalid = { message: "The agent token is invalid.", ok: false };

describe("eve tokens", () => {
  test("a token names its person, workspace, sessions and model until it expires", async () => {
    for (const subject of [creating, acting]) {
      const token = await codec.mint(subject, NOW);
      assert.deepEqual(await codec.verify(token, NOW), { ok: true, subject });
      const lastSecond = NOW + (EVE_TOKEN_TTL_SECONDS - 1) * 1000;
      assert.deepEqual(await codec.verify(token, lastSecond), { ok: true, subject });
      assert.deepEqual(await codec.verify(token, NOW + EVE_TOKEN_TTL_SECONDS * 1000), {
        message: "The agent token has expired.",
        ok: false,
      });
    }
  });

  test("a creation token carries no eve session", async () => {
    assert.ok(!("eveSessionId" in decodeJwt(await codec.mint(creating, NOW))));
  });

  test("a token another key signed, or anyone altered, is invalid", async () => {
    const token = await codec.mint(acting, NOW);
    assert.deepEqual(await createEveTokenCodec(randomBytes(32)).verify(token, NOW), invalid);
    const [header = "", , signature = ""] = token.split(".");
    const otherSession = Buffer.from(
      JSON.stringify({ ...decodeJwt(token), eveSessionId: "wrun_B" }),
    ).toString("base64url");
    assert.deepEqual(await codec.verify(`${header}.${otherSession}.${signature}`, NOW), invalid);
    assert.deepEqual(await codec.verify(`${token}.extra`, NOW), invalid);
  });

  test("a token for another audience or issuer, unsigned, or missing a claim is invalid", async () => {
    const iat = Math.floor(NOW / 1000);
    const claims = {
      agentSessionId: creating.agentSessionId,
      model: creating.model,
      organizationId: creating.organizationId,
    };
    const signedWith = (
      payload: Record<string, string>,
      { audience = "dataembed-eve", issuer = "dataembed" } = {},
    ) =>
      new SignJWT(payload)
        .setProtectedHeader({ alg: "HS256" })
        .setAudience(audience)
        .setIssuer(issuer)
        .setSubject("user-1")
        .setIssuedAt(iat)
        .setExpirationTime(iat + 60)
        .sign(key);
    const { model: _model, ...noModel } = claims;
    for (const token of [
      "",
      "not-a-token",
      await signedWith(claims, { audience: "someone-else" }),
      await signedWith(claims, { issuer: "someone-else" }),
      await signedWith(noModel),
      await signedWith({ ...claims, agentSessionId: "not-a-uuid" }),
      new UnsecuredJWT(claims)
        .setAudience("dataembed-eve")
        .setIssuer("dataembed")
        .setSubject("user-1")
        .setExpirationTime(iat + 60)
        .encode(),
    ]) {
      assert.deepEqual(await codec.verify(token, NOW), invalid, token);
    }
  });
});
