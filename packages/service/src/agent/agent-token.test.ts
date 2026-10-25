import "../testing/test-env";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { hkdfSecret } from "../crypto/derive-secret";
import type { AgentTokenPayload } from "./agent-token";
import {
  AGENT_TOKEN_MAX_TTL_SECONDS,
  agentTokenPayloadSchema,
  createAgentTokenCodec,
  mintAgentToken,
  verifyAgentToken,
} from "./agent-token";

/** Copilot tokens: round trip, expiry, tampering, wrong keys and malformed input. */

const claims = {
  eveSessionId: "wrun_abc",
  organizationId: "org-1",
  threadId: "6f1c1a6e-7f0e-4c1e-9a43-1b2f0d6c9e11",
  userId: "user-1",
};

/** Re-encodes a token's payload with `edit` applied, keeping the original signature. */
const tamper = (token: string, edit: (payload: AgentTokenPayload) => AgentTokenPayload) => {
  const [payloadPart = "", signature = ""] = token.split(".");
  const payload = agentTokenPayloadSchema.parse(
    JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf-8")),
  );
  return `${Buffer.from(JSON.stringify(edit(payload))).toString("base64url")}.${signature}`;
};

describe("agent tokens", () => {
  test("round-trips the claims with the deployment key", () => {
    const minted = mintAgentToken(claims);
    assert.deepEqual(verifyAgentToken(minted.token), minted.payload);
    assert.deepEqual(minted.payload, {
      exp: minted.payload.exp,
      org: "org-1",
      sid: "wrun_abc",
      sub: "user-1",
      thread: claims.threadId,
      v: 1,
    });
    const ttl = minted.expiresAt.getTime() / 1000 - Date.now() / 1000;
    assert.ok(ttl > AGENT_TOKEN_MAX_TTL_SECONDS - 5 && ttl <= AGENT_TOKEN_MAX_TTL_SECONDS);
  });

  test("allows a null session only as minted (the server's creation token)", () => {
    const minted = mintAgentToken({ ...claims, eveSessionId: null }, { ttlSeconds: 60 });
    assert.equal(verifyAgentToken(minted.token)?.sid, null);
  });

  test("expires, and never lives longer than 15 minutes", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const minted = mintAgentToken(claims, { now, ttlSeconds: 10 });
    assert.ok(verifyAgentToken(minted.token, new Date(now.getTime() + 9000)));
    assert.equal(verifyAgentToken(minted.token, new Date(now.getTime() + 10_000)), null);
    const capped = mintAgentToken(claims, { now, ttlSeconds: 86_400 });
    assert.equal(capped.payload.exp - now.getTime() / 1000, AGENT_TOKEN_MAX_TTL_SECONDS);
    assert.throws(() => mintAgentToken(claims, { ttlSeconds: 0 }), RangeError);
  });

  test("rejects tampered payloads and signatures", () => {
    const { token } = mintAgentToken(claims);
    assert.equal(
      verifyAgentToken(
        tamper(token, (payload) => ({
          ...payload,
          thread: "00000000-0000-4000-8000-000000000000",
        })),
      ),
      null,
    );
    assert.equal(
      verifyAgentToken(tamper(token, (payload) => ({ ...payload, exp: payload.exp + 3600 }))),
      null,
    );
    const [payloadPart] = token.split(".");
    assert.equal(verifyAgentToken(`${payloadPart}.${"A".repeat(43)}`), null);
    assert.equal(verifyAgentToken(`${payloadPart}.`), null);
  });

  test("rejects tokens signed with another key, even with a far-future expiry", () => {
    const foreign = createAgentTokenCodec(hkdfSecret("someone-else's-secret", "agent-token"));
    assert.equal(verifyAgentToken(foreign.mint(claims).token), null);
    const mine = createAgentTokenCodec(hkdfSecret("root", "agent-token"));
    const now = new Date();
    const forged = mine.mint(claims, { now: new Date(now.getTime() + 3_600_000) });
    assert.equal(mine.verify(forged.token, now), null, "exp beyond the max TTL is refused");
  });

  test("rejects malformed tokens", () => {
    for (const token of ["", "abc", "a.b.c", "de_123", "...", "eyJ2IjoxfQ.sig"]) {
      assert.equal(verifyAgentToken(token), null, token);
    }
  });
});
