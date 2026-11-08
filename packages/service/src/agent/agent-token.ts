/**
 * The bearer an agent session's MCP calls carry (`dea_…`): which session, acting for which person
 * in which workspace, until when, signed with a key derived from the auth secret. A valid
 * signature is not enough to act: `/api/mcp` reads the session's row on every request
 * (`session-principal.ts`), so a retired session's token stops at once. It lives an hour, since
 * the vault that holds it is the session's to use; a session's token is minted afresh as it runs.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { deriveSecret } from "../crypto/derive-secret";

const AGENT_TOKEN_PREFIX = "dea_";

/** How long a minted token works. */
export const AGENT_TOKEN_TTL_MS = 60 * 60_000;

/** The signed payload: the session (`sid`), its person (`sub`), workspace (`org`), expiry (s). */
const claimsSchema = z.object({
  exp: z.number().int(),
  org: z.string().min(1),
  sid: z.uuid(),
  sub: z.string().min(1),
});

/** Whom a token names. */
export interface AgentTokenSubject {
  agentSessionId: string;
  organizationId: string;
  userId: string;
}

type VerifiedAgentToken = { ok: true; subject: AgentTokenSubject } | { message: string; ok: false };

const INVALID: VerifiedAgentToken = { message: "Invalid agent token.", ok: false };

/** Whether a bearer token is an agent session's (`dea_…`). */
export const isAgentToken = (token: string) => token.startsWith(AGENT_TOKEN_PREFIX);

const decodedClaims = (payload: string) => {
  try {
    return claimsSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf-8")))
      .data;
  } catch {
    // Not JSON: a payload nobody signed.
    return null;
  }
};

/** Mints and verifies tokens with `key` (the deployment's, or a test's). */
export const createAgentTokenCodec = (key: Buffer) => {
  const sign = (payload: string) => createHmac("sha256", key).update(payload).digest();

  const mint = (subject: AgentTokenSubject, now = Date.now()) => {
    const claims: z.infer<typeof claimsSchema> = {
      exp: Math.floor((now + AGENT_TOKEN_TTL_MS) / 1000),
      org: subject.organizationId,
      sid: subject.agentSessionId,
      sub: subject.userId,
    };
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return `${AGENT_TOKEN_PREFIX}${payload}.${sign(payload).toString("base64url")}`;
  };

  /** The token's subject when it is ours, unaltered and unexpired; never throws. */
  const verify = (token: string, now = Date.now()): VerifiedAgentToken => {
    if (!isAgentToken(token)) {
      return INVALID;
    }
    const [payload = "", signature = "", ...rest] = token
      .slice(AGENT_TOKEN_PREFIX.length)
      .split(".");
    const presented = Buffer.from(signature, "base64url");
    const expected = sign(payload);
    if (
      rest.length > 0 ||
      presented.length !== expected.length ||
      !timingSafeEqual(presented, expected)
    ) {
      return INVALID;
    }
    const claims = decodedClaims(payload);
    if (!claims) {
      return INVALID;
    }
    if (claims.exp * 1000 <= now) {
      return { message: "This agent token has expired.", ok: false };
    }
    return {
      ok: true,
      subject: { agentSessionId: claims.sid, organizationId: claims.org, userId: claims.sub },
    };
  };

  return { mint, verify };
};

let deploymentCodec: ReturnType<typeof createAgentTokenCodec> | null = null;

/** The deployment's codec, built on first use so a missing auth secret fails only agent work. */
const codec = () => {
  deploymentCodec ??= createAgentTokenCodec(deriveSecret("agent-token"));
  return deploymentCodec;
};

/** A token for the session `subject` names, working for `AGENT_TOKEN_TTL_MS` from `now`. */
export const mintAgentToken = (subject: AgentTokenSubject, now?: number) =>
  codec().mint(subject, now);

/** The subject of a token this deployment minted, unexpired; otherwise why not. */
export const verifyAgentToken = (token: string, now?: number) => codec().verify(token, now);
