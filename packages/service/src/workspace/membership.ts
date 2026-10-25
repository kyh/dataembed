/** Membership lookups shared by the places that re-check access after it was granted. */
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, user } from "@repo/db/drizzle-schema-auth";

/** Whether `userId` currently belongs to the workspace `organizationId`. */
export const isWorkspaceMember = async (organizationId: string, userId: string) => {
  const membership = await db.query.member.findFirst({
    columns: { id: true },
    where: { organizationId, userId },
  });
  return membership !== undefined;
};

/** A ban as better-auth's admin plugin stores it on the user. */
export interface BanState {
  banExpires: Date | null;
  banned: boolean | null;
}

/** Whether a ban is in force at `now`: banned, with no end or an end still ahead. */
export const isBanActive = ({ banExpires, banned }: BanState, now: Date) =>
  banned === true && (banExpires === null || banExpires > now);

/**
 * Whether `userId` may act in `organizationId` now: a member who isn't under an active ban. What
 * runs a person (or their copilot) started, and their copilot itself, check before acting on.
 */
export const personHasStanding = async (organizationId: string, userId: string) => {
  const [row] = await db
    .select({ banExpires: user.banExpires, banned: user.banned })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)))
    .limit(1);
  return row !== undefined && !isBanActive(row, new Date());
};
