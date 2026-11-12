// Only the app calls eve: it signs one of these for each call, so a token that leaks opens one
// session, as one person, for minutes. better-auth's jwt plugin signs and checks them
// (`auth/eve-tokens.ts`); eve's channel admits with them (`eve-admission.ts`).
import { z } from "zod";

import { eveTokenAuth } from "../auth/eve-tokens";

export const EVE_TOKEN_TTL_SECONDS = 5 * 60;

const claimsSchema = z.object({
  agentSessionId: z.uuid(),
  /** Absent on a token that creates the eve session; then only that creation is open to it. */
  eveSessionId: z.string().min(1).optional(),
  eveSessionNumber: z.int().positive(),
  model: z.string().min(1),
  organizationId: z.string().min(1),
  sub: z.string().min(1),
});

export interface EveTokenSubject {
  agentSessionId: string;
  eveSessionId: string | null;
  /** Which of the agent session's eve sessions: a thread starts another once one ends. */
  eveSessionNumber: number;
  /** The AI Gateway model the session's next model calls use. */
  model: string;
  organizationId: string;
  userId: string;
}

export type VerifiedEveToken =
  | { ok: true; subject: EveTokenSubject }
  | { message: string; ok: false };

/** The create's `operationId`: one per eve session of an agent session, so a retry makes none. */
export const eveOperationId = (agentSessionId: string, eveSessionNumber: number) =>
  `${agentSessionId}.${eveSessionNumber}`;

export const mintEveToken = async (subject: EveTokenSubject, now = Date.now()) => {
  const iat = Math.floor(now / 1000);
  const payload: z.infer<typeof claimsSchema> & { exp: number; iat: number } = {
    agentSessionId: subject.agentSessionId,
    eveSessionNumber: subject.eveSessionNumber,
    exp: iat + EVE_TOKEN_TTL_SECONDS,
    iat,
    model: subject.model,
    organizationId: subject.organizationId,
    sub: subject.userId,
  };
  if (subject.eveSessionId !== null) {
    payload.eveSessionId = subject.eveSessionId;
  }
  const { token } = await eveTokenAuth().api.signJWT({ body: { payload } });
  return token;
};

export const verifyEveToken = async (token: string): Promise<VerifiedEveToken> => {
  const { payload } = await eveTokenAuth().api.verifyJWT({ body: { token } });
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
      model: claims.data.model,
      organizationId: claims.data.organizationId,
      userId: claims.data.sub,
    },
  };
};
