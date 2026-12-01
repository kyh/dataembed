import type { InvitationStatus } from "@repo/contract/invitation/invitation-schema";
import { and, eq, gt, inArray, sql } from "@repo/db";
import type { DbTransaction } from "@repo/db/drizzle-client";
import { invitations } from "@repo/db/drizzle-schema-auth";

import { conflict } from "../errors.ts";

type StoredInvitation = Pick<typeof invitations.$inferSelect, "expiresAt" | "status">;

/** Expired is only ever read from the term, never written. */
export type ClosingStatus = Exclude<InvitationStatus, "open" | "expired">;

/** Open while its term runs; expired from the moment it ends. */
export const awaitingStatusAt = (expiresAt: Date, now: Date) =>
  (expiresAt > now ? "open" : "expired") satisfies "open" | "expired";

export const invitationStatusAt = (row: StoredInvitation, now: Date) => {
  switch (row.status) {
    case "pending": {
      return awaitingStatusAt(row.expiresAt, now);
    }

    case "accepted":
    case "declined":
    case "revoked": {
      return row.status satisfies InvitationStatus;
    }

    default: {
      const exhaustive: never = row.status;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** Open or expired: the rows `invitationStatusAt` reads as either. */
export const AWAITING_ANSWER = eq(invitations.status, "pending");

/** The rows `invitationStatusAt` reads as open. */
export const openAt = (now: Date) => and(AWAITING_ANSWER, gt(invitations.expiresAt, now));

export const addressedTo = (workspaceId: string, email: string) =>
  and(
    eq(invitations.workspaceId, workspaceId),
    eq(sql`lower(${invitations.email})`, email.toLowerCase()),
  );

type Closing = { ids: readonly string[] } | { email: string; workspaceId: string };

/** Closes only rows still awaiting an answer, so a closed one stays as it ended. Answers their ids. */
export const closeInvitations = async (tx: DbTransaction, which: Closing, as: ClosingStatus) => {
  if ("ids" in which && which.ids.length === 0) {
    return [];
  }

  const selected =
    "ids" in which
      ? inArray(invitations.id, [...which.ids])
      : addressedTo(which.workspaceId, which.email);

  const closed = await tx
    .update(invitations)
    .set({ status: as })
    .where(and(selected, AWAITING_ANSWER))
    .returning({ id: invitations.id });

  return closed.map(({ id }) => id);
};

const CLOSED_INVITATION = {
  accepted: "This invitation was already accepted.",
  declined: "This invitation was declined. Ask for a new one.",
  expired: "This invitation expired. Ask for a new one.",
  revoked: "This invitation was revoked. Ask for a new one.",
} satisfies Record<Exclude<InvitationStatus, "open">, string>;

/** Accepting or declining one that isn't open is a decision already taken: CONFLICT. */
export const assertOpen = (row: StoredInvitation, now: Date) => {
  const status = invitationStatusAt(row, now);

  if (status !== "open") {
    throw conflict(CLOSED_INVITATION[status]);
  }
};
