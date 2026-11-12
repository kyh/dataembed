import "../testing/test-env";

import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { z } from "zod";

import { eveTokenAuth } from "../auth/eve-tokens";
import { dbSuiteSkip } from "../testing/db-suite";
import { authFetch } from "../testing/oauth";
import type { SignedUpPerson } from "../testing/people";
import { removePeople, signUp } from "../testing/people";
import { closeTestPools } from "../testing/workspace-fixture";
import { EVE_TOKEN_TTL_SECONDS, mintEveToken, verifyEveToken } from "./eve-token";

const creating = {
  agentSessionId: randomUUID(),
  eveSessionId: null,
  eveSessionNumber: 1,
  model: "anthropic/claude-opus-5.5",
  organizationId: randomUUID(),
  userId: "user-1",
};
const acting = { ...creating, eveSessionId: "wrun_A" };
const invalid = { message: "The agent token is invalid or expired.", ok: false };

/** A JWT's header or payload, decoded. */
const jwtPartSchema = z.record(z.string(), z.json());
type JwtPart = z.infer<typeof jwtPartSchema>;

const segment = (value: JwtPart) => Buffer.from(JSON.stringify(value)).toString("base64url");

const decoded = (part: string) =>
  jwtPartSchema.parse(JSON.parse(Buffer.from(part, "base64url").toString()));

const partsOf = (token: string) => {
  const [header = "", payload = "", signature = ""] = token.split(".");
  return { header, payload, signature };
};

const signedByPlugin = async (payload: Record<string, number | string>) => {
  const { token } = await eveTokenAuth().api.signJWT({ body: { payload } });
  return token;
};

describe("eve tokens", { skip: dbSuiteSkip }, () => {
  let person: SignedUpPerson;

  before(async () => {
    person = await signUp("Token holder");
  });

  after(async () => {
    await removePeople([person.id]);
    await closeTestPools();
  });

  test("a token names its person, workspace, sessions, session number and model until it expires", async () => {
    for (const subject of [creating, acting]) {
      assert.deepEqual(await verifyEveToken(await mintEveToken(subject)), { ok: true, subject });
      const nearlyExpired = Date.now() - (EVE_TOKEN_TTL_SECONDS - 30) * 1000;
      assert.deepEqual(await verifyEveToken(await mintEveToken(subject, nearlyExpired)), {
        ok: true,
        subject,
      });
      const expired = Date.now() - (EVE_TOKEN_TTL_SECONDS + 60) * 1000;
      assert.deepEqual(await verifyEveToken(await mintEveToken(subject, expired)), invalid);
    }
  });

  test("a creation token carries no eve session", async () => {
    const { payload } = partsOf(await mintEveToken(creating));
    assert.ok(!("eveSessionId" in decoded(payload)));
  });

  test("a token anyone altered, or another key signed, is invalid", async () => {
    const token = await mintEveToken(acting);
    const { header, payload, signature } = partsOf(token);
    const otherSession = segment({ ...decoded(payload), eveSessionId: "wrun_B" });
    const { privateKey } = generateKeyPairSync("ed25519");
    const foreign = sign(null, Buffer.from(`${header}.${payload}`), privateKey).toString(
      "base64url",
    );
    const unsigned = segment({ ...decoded(header), alg: "none" });
    for (const forged of [
      `${header}.${otherSession}.${signature}`,
      `${header}.${payload}.${signature.slice(0, -2)}`,
      `${header}.${payload}.${foreign}`,
      `${unsigned}.${payload}.`,
      `${token}.extra`,
      "",
      "not-a-token",
    ]) {
      assert.deepEqual(await verifyEveToken(forged), invalid, forged);
    }
  });

  test("a token for another audience or issuer, or missing a claim, is invalid", async () => {
    const claims = {
      agentSessionId: creating.agentSessionId,
      eveSessionNumber: creating.eveSessionNumber,
      model: creating.model,
      organizationId: creating.organizationId,
      sub: creating.userId,
    };
    const { model: _model, ...noModel } = claims;
    for (const token of [
      await signedByPlugin({ ...claims, aud: "someone-else" }),
      await signedByPlugin({ ...claims, iss: "someone-else" }),
      await signedByPlugin(noModel),
      await signedByPlugin({ ...claims, agentSessionId: "not-a-uuid" }),
      await signedByPlugin({ ...claims, eveSessionNumber: 0 }),
      await signedByPlugin({ email: "someone@example.com", name: "Someone", sub: person.id }),
    ]) {
      assert.deepEqual(await verifyEveToken(token), invalid, token);
    }
  });

  test("a signed-in person gets no token and no key set", async () => {
    const cookie = person.headers.get("cookie") ?? "";
    for (const path of ["/token", "/jwks"]) {
      const response = await authFetch(path, { headers: { cookie } });
      assert.equal(response.status, 404, path);
    }
    const session = await authFetch("/get-session", { headers: { cookie } });
    assert.equal(session.status, 200);
    assert.equal(session.headers.get("set-auth-jwt"), null);
  });
});
