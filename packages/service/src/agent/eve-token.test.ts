import "../testing/test-env";

import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { signJWT } from "better-auth/crypto";
import { z } from "zod";

import { deriveSecret } from "../crypto/derive-secret";
import { EVE_TOKEN_TTL_SECONDS, mintEveToken, verifyEveToken } from "./eve-token";

const creating = {
  agentSessionId: randomUUID(),
  eveSessionId: null,
  eveSessionNumber: 1,
  userId: randomUUID(),
  workspaceId: randomUUID(),
};

const acting = { ...creating, eveSessionId: "wrun_A" };
const invalid = { message: "The agent token is invalid or expired.", ok: false };

const jwtPartSchema = z.record(z.string(), z.json());

type JwtPart = z.infer<typeof jwtPartSchema>;

const segment = (value: JwtPart) => Buffer.from(JSON.stringify(value)).toString("base64url");

const decoded = (part: string) =>
  jwtPartSchema.parse(JSON.parse(Buffer.from(part, "base64url").toString()));

const partsOf = (token: string) => {
  const [header = "", payload = "", signature = ""] = token.split(".");

  return { header, payload, signature };
};

const signedAsOurs = (payload: Record<string, number | string>) =>
  signJWT(payload, deriveSecret("eve-token").toString("base64url"), EVE_TOKEN_TTL_SECONDS);

describe("eve tokens", () => {
  test("a token names its person, workspace, sessions and session number until it expires", async (context) => {
    for (const subject of [creating, acting]) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      assert.deepEqual(await verifyEveToken(await mintEveToken(subject)), { ok: true, subject });
    }

    context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const token = await mintEveToken(acting);
    context.mock.timers.tick((EVE_TOKEN_TTL_SECONDS - 30) * 1000);
    assert.deepEqual(await verifyEveToken(token), { ok: true, subject: acting });
    context.mock.timers.tick(90 * 1000);
    assert.deepEqual(await verifyEveToken(token), invalid);
  });

  test("a creation token carries no eve session", async () => {
    const { payload } = partsOf(await mintEveToken(creating));
    assert.ok(!("eveSessionId" in decoded(payload)));
  });

  test("a token anyone altered, or another key signed, is invalid", async () => {
    const token = await mintEveToken(acting);
    const { header, payload, signature } = partsOf(token);
    const otherSession = segment({ ...decoded(payload), eveSessionId: "wrun_B" });

    const foreign = createHmac("sha256", "another secret")
      .update(`${header}.${payload}`)
      .digest("base64url");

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
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      assert.deepEqual(await verifyEveToken(forged), invalid, forged);
    }
  });

  test("a token of ours missing a claim, or with one misshapen, is invalid", async () => {
    const claims = {
      agentSessionId: creating.agentSessionId,
      eveSessionNumber: creating.eveSessionNumber,
      sub: creating.userId,
      workspaceId: creating.workspaceId,
    };

    const { workspaceId: _workspaceId, ...noWorkspace } = claims;
    const minted = await verifyEveToken(await signedAsOurs(claims));
    assert.equal(minted.ok, true, "the claims as minted");

    for (const token of [
      await signedAsOurs(noWorkspace),
      await signedAsOurs({ ...claims, agentSessionId: "not-a-uuid" }),
      await signedAsOurs({ ...claims, eveSessionNumber: 0 }),
      await signedAsOurs({ email: "someone@example.com", name: "Someone", sub: "user-1" }),
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      assert.deepEqual(await verifyEveToken(token), invalid, token);
    }
  });
});
