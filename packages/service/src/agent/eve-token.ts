// Only the app calls eve: it signs one of these for each call, so a token that leaks opens one
// session, as one person, for minutes. Signed and checked with a key of this purpose alone,
// derived from the auth secret (`crypto/derive-secret.ts`): eve's channel runs in this deployment
// and admits with them (`eve-admission.ts`), so no key is stored or served.
import { signJWT, verifyJWT } from "better-auth/crypto";
import { z } from "zod";

import { deriveSecret } from "../crypto/derive-secret";

export const EVE_TOKEN_TTL_SECONDS = 5 * 60;

const claimsSchema = z.object({
  agentSessionId: z.uuid(),
  /** Absent on a token that creates the eve session; then only that creation is open to it. */
  eveSessionId: z.string().min(1).optional(),
  eveSessionNumber: z.int().positive(),
  organizationId: z.string().min(1),
  sub: z.string().min(1),
});

export interface EveTokenSubject {
  agentSessionId: string;
  eveSessionId: string | null;
  /** Which of the agent session's eve sessions: a thread starts another once one ends. */
  eveSessionNumber: number;
  organizationId: string;
  userId: string;
}

export type VerifiedEveToken =
  | { ok: true; subject: EveTokenSubject }
  | { message: string; ok: false };

/** The create's `operationId`: one per eve session of an agent session, so a retry makes none. */
export const eveOperationId = (agentSessionId: string, eveSessionNumber: number) =>
  `${agentSessionId}.${eveSessionNumber}`;

const signingSecret = () => deriveSecret("eve-token").toString("base64url");

export const mintEveToken = async (subject: EveTokenSubject) => {
  const payload: z.infer<typeof claimsSchema> = {
    agentSessionId: subject.agentSessionId,
    eveSessionNumber: subject.eveSessionNumber,
    organizationId: subject.organizationId,
    sub: subject.userId,
  };
  if (subject.eveSessionId !== null) {
    payload.eveSessionId = subject.eveSessionId;
  }
  return await signJWT(payload, signingSecret(), EVE_TOKEN_TTL_SECONDS);
};

export const verifyEveToken = async (token: string): Promise<VerifiedEveToken> => {
  const payload: unknown = await verifyJWT(token, signingSecret());
  const claims = claimsSchema.safeParse(payload);
  if (!claims.success) {
    return { message: "The agent token is invalid or expired.", ok: false };
  }
  return {
    ok: true,
    subject: {
      agentSessionId: claims.data.agentSessionId,
      eveSessionId: claims.data.eveSessionId ?? null,
      eveSessionNumber: claims.data.eveSessionNumber,
      organizationId: claims.data.organizationId,
      userId: claims.data.sub,
    },
  };
};
