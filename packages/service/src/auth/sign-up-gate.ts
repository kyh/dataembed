// Checked in better-auth's `user.create.before`, which every sign-up goes through. On Vercel with
// no operator listed it fails closed: nobody can approve, so only invitations get in.
import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";
import { and, eq, gt, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { waitlist } from "@repo/db/drizzle-schema";
import { invitation } from "@repo/db/drizzle-schema-auth";
import { APIError } from "better-auth/api";

import { env } from "../env";
import { isOperatorAddress } from "./operators";

export type SignUpGate = { kind: "invite-only"; operators: ReadonlySet<string> } | { kind: "open" };

export const signUpGateOf = ({
  operators,
  vercel,
}: {
  operators: ReadonlySet<string>;
  vercel: boolean;
}): SignUpGate =>
  operators.size > 0 || vercel ? { kind: "invite-only", operators } : { kind: "open" };

export const SIGN_UP_GATE = signUpGateOf({
  operators: env.OPERATOR_EMAILS,
  vercel: Boolean(process.env.VERCEL),
});

export const SIGN_UP_NOT_APPROVED_MESSAGE =
  "Dataembed is invite-only for now: join the waitlist, and we'll email you once you're in.";

const approvedOnWaitlist = async (address: string) => {
  const [row] = await db
    .select({ id: waitlist.id })
    .from(waitlist)
    .where(and(eq(sql`lower(${waitlist.email})`, address), eq(waitlist.status, "approved")))
    .limit(1);
  return row !== undefined;
};

const invitedToAWorkspace = async (address: string) => {
  const [row] = await db
    .select({ id: invitation.id })
    .from(invitation)
    .where(
      and(
        eq(sql`lower(${invitation.email})`, address),
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, new Date()),
      ),
    )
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
    (await approvedOnWaitlist(address)) ||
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
