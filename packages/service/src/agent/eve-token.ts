// Only the app calls eve: it signs one of these for each call, so a token that leaks opens one
// session, as one person, for minutes. eve verifies it in its channel (`eve-admission.ts`).
import type { JWTPayload } from "jose";
import { errors, jwtVerify, SignJWT } from "jose";
import { z } from "zod";

import { deriveSecret } from "../crypto/derive-secret";

export const EVE_TOKEN_TTL_SECONDS = 5 * 60;

const ISSUER = "dataembed";
const AUDIENCE = "dataembed-eve";
const ALGORITHM = "HS256";

const claimsSchema = z.object({
  agentSessionId: z.uuid(),
  /** Absent on a token that creates the eve session; then only that creation is open to it. */
  eveSessionId: z.string().min(1).optional(),
  model: z.string().min(1),
  organizationId: z.string().min(1),
  sub: z.string().min(1),
});

export interface EveTokenSubject {
  agentSessionId: string;
  eveSessionId: string | null;
  /** The AI Gateway model the session's next model calls use. */
  model: string;
  organizationId: string;
  userId: string;
}

export type VerifiedEveToken =
  | { ok: true; subject: EveTokenSubject }
  | { message: string; ok: false };

const INVALID: VerifiedEveToken = { message: "The agent token is invalid.", ok: false };

export const createEveTokenCodec = (secret: Uint8Array) => {
  const mint = async (subject: EveTokenSubject, now = Date.now()) => {
    const issuedAt = Math.floor(now / 1000);
    const claims: JWTPayload = {
      agentSessionId: subject.agentSessionId,
      model: subject.model,
      organizationId: subject.organizationId,
    };
    if (subject.eveSessionId !== null) {
      claims.eveSessionId = subject.eveSessionId;
    }
    return await new SignJWT(claims)
      .setProtectedHeader({ alg: ALGORITHM })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(subject.userId)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + EVE_TOKEN_TTL_SECONDS)
      .sign(secret);
  };

  const verify = async (token: string, now = Date.now()): Promise<VerifiedEveToken> => {
    try {
      const { payload } = await jwtVerify(token, secret, {
        algorithms: [ALGORITHM],
        audience: AUDIENCE,
        currentDate: new Date(now),
        issuer: ISSUER,
      });
      const claims = claimsSchema.safeParse(payload);
      if (!claims.success) {
        return INVALID;
      }
      return {
        ok: true,
        subject: {
          agentSessionId: claims.data.agentSessionId,
          eveSessionId: claims.data.eveSessionId ?? null,
          model: claims.data.model,
          organizationId: claims.data.organizationId,
          userId: claims.data.sub,
        },
      };
    } catch (error) {
      if (error instanceof errors.JWTExpired) {
        return { message: "The agent token has expired.", ok: false };
      }
      return INVALID;
    }
  };

  return { mint, verify };
};

let deploymentCodec: ReturnType<typeof createEveTokenCodec> | null = null;

/** Built on first use, so a missing auth secret fails only agent work. */
const codec = () => {
  deploymentCodec ??= createEveTokenCodec(deriveSecret("eve-token"));
  return deploymentCodec;
};

export const mintEveToken = (subject: EveTokenSubject, now?: number) => codec().mint(subject, now);

export const verifyEveToken = (token: string, now?: number) => codec().verify(token, now);
