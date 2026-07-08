import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";

import type { Db } from "@repo/db/drizzle-client";
import { searchSessions } from "@repo/db/drizzle-schema";

export type SessionRow = typeof searchSessions.$inferSelect;

/**
 * Access rule: anonymous sessions (userId null) are readable/runnable by
 * anyone holding the unguessable session UUID; owned sessions are
 * owner-only. Mutations use the same rule — anonymous sessions are
 * intentionally open to the link holder (self-hosted demo semantics).
 */
export const assertRowAccess = <T extends { userId: string | null }>(
  session: T | undefined,
  userId: string | null,
): T => {
  if (!session) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Search session not found" });
  }

  if (session.userId !== null && session.userId !== userId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to this session" });
  }

  return session;
};

/** Load-then-check variant for callers that don't already hold the row. */
export const assertSessionAccess = async (
  db: Db,
  sessionId: string,
  userId: string | null,
): Promise<SessionRow> => {
  const session = await db.query.searchSessions.findFirst({
    where: eq(searchSessions.id, sessionId),
  });

  return assertRowAccess(session, userId);
};
