// An invitation's status in the contract's words. The table is better-auth's, whose `pending` means
// two states (open, or expired once its term ends), so only this module names its stored words: the
// status a row reads as, its SQL twins, the one writer of closing statuses and the refusals of a
// closed one. Callers hold the workspace's team lock.
import type { InvitationStatus } from "@repo/contract/workspace/workspace-schema";
import { and, eq, gt, inArray, sql } from "@repo/db";
import { invitation } from "@repo/db/drizzle-schema-auth";

import type { DbTransaction } from "./db-executor";
import { conflict } from "./errors";

type StoredInvitation = Pick<typeof invitation.$inferSelect, "expiresAt" | "status">;

/** Expired is only ever read from the term, never written. */
export type ClosingStatus = Exclude<InvitationStatus, "open" | "expired">;

const STORED_CLOSING = {
  accepted: "accepted",
  declined: "rejected",
  revoked: "canceled",
} as const satisfies Record<ClosingStatus, StoredInvitation["status"]>;

/** Open while its term runs; expired from the moment it ends. */
export const awaitingStatusAt = (expiresAt: Date, now: Date): "open" | "expired" =>
  expiresAt > now ? "open" : "expired";

export const invitationStatusAt = (row: StoredInvitation, now: Date): InvitationStatus => {
  switch (row.status) {
    case "pending": {
      return awaitingStatusAt(row.expiresAt, now);
    }
    case "accepted": {
      return "accepted";
    }
    case "rejected": {
      return "declined";
    }
    case "canceled": {
      return "revoked";
    }
    default: {
      throw row.status satisfies never;
    }
  }
};

/** Open or expired: the rows `invitationStatusAt` reads as either. */
export const AWAITING_ANSWER = eq(invitation.status, "pending");

/** The rows `invitationStatusAt` reads as open. */
export const openAt = (now: Date) => and(AWAITING_ANSWER, gt(invitation.expiresAt, now));

export const addressedTo = (organizationId: string, email: string) =>
  and(
    eq(invitation.organizationId, organizationId),
    eq(sql`lower(${invitation.email})`, email.toLowerCase()),
  );

type Closing = { ids: readonly string[] } | { email: string; organizationId: string };

/** Closes only rows still awaiting an answer, so a closed one stays as it ended. Answers their ids. */
export const closeInvitations = async (
  tx: DbTransaction,
  which: Closing,
  as: ClosingStatus,
): Promise<string[]> => {
  if ("ids" in which && which.ids.length === 0) {
    return [];
  }
  const selected =
    "ids" in which
      ? inArray(invitation.id, [...which.ids])
      : addressedTo(which.organizationId, which.email);
  const closed = await tx
    .update(invitation)
    .set({ status: STORED_CLOSING[as] })
    .where(and(selected, AWAITING_ANSWER))
    .returning({ id: invitation.id });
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
