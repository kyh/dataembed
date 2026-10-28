/**
 * Copilot bearer tokens: short-lived HMAC-SHA256 tokens that let a browser (or the server, when
 * it creates the session) talk to eve's `/eve/v1/*` routes for exactly one thread. eve doesn't
 * enforce session ownership, so the eve channel verifies the token and pins every session route
 * to the session it names.
 *
 * Format: `base64url(JSON payload) + "." + base64url(HMAC-SHA256(key, payloadPart))`, keyed by
 * `deriveSecret("agent-token")`. Payload `{ v: 1, sub, org, thread, sid, exp }`: `sub` the user,
 * `org` the workspace, `thread` the agent_thread id, `sid` the eve session id (null only on the
 * server's own creation token, before the session exists), `exp` seconds since the epoch, at
 * most 15 minutes ahead.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { deriveSecret, MissingSecretError } from "../crypto/derive-secret";

/** Longest a token lives; verification also refuses tokens claiming a later expiry. */
export const AGENT_TOKEN_MAX_TTL_SECONDS = 15 * 60;
/** Tolerated clock difference between the minting and the verifying server. */
const CLOCK_SKEW_SECONDS = 60;

export const agentTokenPayloadSchema = z.object({
  exp: z.number().int().positive(),
  org: z.string().min(1),
  sid: z.string().min(1).nullable(),
  sub: z.string().min(1),
  thread: z.uuid(),
  v: z.literal(1),
});
export type AgentTokenPayload = z.infer<typeof agentTokenPayloadSchema>;

interface AgentTokenClaims {
  /** The eve session the token is pinned to; null only before it exists. */
  eveSessionId: string | null;
  organizationId: string;
  threadId: string;
  userId: string;
}

interface MintedAgentToken {
  expiresAt: Date;
  payload: AgentTokenPayload;
  token: string;
}

interface MintOptions {
  now?: Date;
  /** Seconds until expiry, at most 15 minutes (the default). */
  ttlSeconds?: number;
}

const sign = (key: Buffer, payloadPart: string) =>
  createHmac("sha256", key).update(payloadPart).digest();

const decodePayload = (payloadPart: string) => {
  try {
    const parsed = agentTokenPayloadSchema.safeParse(
      JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf-8")),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/**
 * Mints and verifies tokens under an explicit key (the deployment's is
 * `deriveSecret("agent-token")`; tests pass others).
 */
export const createAgentTokenCodec = (key: Buffer) => ({
  mint: (claims: AgentTokenClaims, options: MintOptions = {}): MintedAgentToken => {
    const ttl = Math.min(
      options.ttlSeconds ?? AGENT_TOKEN_MAX_TTL_SECONDS,
      AGENT_TOKEN_MAX_TTL_SECONDS,
    );
    if (ttl <= 0) {
      throw new RangeError("An agent token must live at least one second.");
    }
    const now = Math.floor((options.now ?? new Date()).getTime() / 1000);
    const payload: AgentTokenPayload = {
      exp: now + ttl,
      org: claims.organizationId,
      sid: claims.eveSessionId,
      sub: claims.userId,
      thread: claims.threadId,
      v: 1,
    };
    const payloadPart = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const token = `${payloadPart}.${sign(key, payloadPart).toString("base64url")}`;
    return { expiresAt: new Date(payload.exp * 1000), payload, token };
  },

  /** The payload of a valid, unexpired token signed with this key; null otherwise. */
  verify: (token: string, now: Date = new Date()): AgentTokenPayload | null => {
    const parts = token.split(".");
    const [payloadPart, signaturePart] = parts;
    if (parts.length !== 2 || !payloadPart || !signaturePart) {
      return null;
    }
    const expected = sign(key, payloadPart);
    const actual = Buffer.from(signaturePart, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return null;
    }
    const payload = decodePayload(payloadPart);
    if (!payload) {
      return null;
    }
    const seconds = Math.floor(now.getTime() / 1000);
    const { exp } = payload;
    const fresh =
      exp > seconds && exp <= seconds + AGENT_TOKEN_MAX_TTL_SECONDS + CLOCK_SKEW_SECONDS;
    return fresh ? payload : null;
  },
});

const defaultCodec = () => createAgentTokenCodec(deriveSecret("agent-token"));

/** Mints a token for a thread with the deployment key. Throws when BETTER_AUTH_SECRET is unset. */
export const mintAgentToken = (claims: AgentTokenClaims, options?: MintOptions) =>
  defaultCodec().mint(claims, options);

/** Verifies a token minted by `mintAgentToken`; null when invalid, expired or unverifiable. */
export const verifyAgentToken = (token: string, now?: Date): AgentTokenPayload | null => {
  try {
    return defaultCodec().verify(token, now);
  } catch (error) {
    if (error instanceof MissingSecretError) {
      return null;
    }
    throw error;
  }
};
