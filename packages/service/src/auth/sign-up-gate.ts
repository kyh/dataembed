import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";
import { and, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { invitations } from "@repo/db/drizzle-schema-auth";
import { APIError } from "better-auth/api";

import { env } from "../env.ts";
import { openAt } from "../invitation/invitations.ts";
import { isApprovedAddress } from "../waitlist/waitlist.ts";
import { isOperatorAddress } from "./operators.ts";

export type SignUpGate = { kind: "invite-only"; operators: ReadonlySet<string> } | { kind: "open" };

export const signUpGateOf = ({
  operators,
  vercel,
}: {
  operators: ReadonlySet<string>;
  vercel: boolean;
}) =>
  (operators.size > 0 || vercel
    ? { kind: "invite-only", operators }
    : { kind: "open" }) satisfies SignUpGate;

export const SIGN_UP_GATE = signUpGateOf({
  operators: env.OPERATOR_EMAILS,
  vercel: env.VERCEL !== undefined,
});

export const SIGN_UP_NOT_APPROVED_MESSAGE =
  "Dataembed is invite-only for now: join the waitlist, and we'll email you once you're in.";

const invitedToAWorkspace = async (address: string) => {
  const [row] = await db
    .select({ id: invitations.id })
    .from(invitations)
    .where(and(eq(sql`lower(${invitations.email})`, address), openAt(new Date())))
    .limit(1);

  return row !== undefined;
};

export const signUpAllowed = async (email: string, gate: SignUpGate = SIGN_UP_GATE) => {
  if (gate.kind === "open") {
    return true;
  }

  const address = email.trim().toLowerCase();

  return (
    isOperatorAddress(address, gate.operators) ||
    (await isApprovedAddress(address)) ||
    (await invitedToAWorkspace(address))
  );
};

export const assertSignUpAllowed = async (email: string, gate: SignUpGate = SIGN_UP_GATE) => {
  if (!(await signUpAllowed(email, gate))) {
    throw new APIError("FORBIDDEN", {
      code: SIGN_UP_NOT_APPROVED,
      message: SIGN_UP_NOT_APPROVED_MESSAGE,
    });
  }
};
