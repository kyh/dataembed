/** Membership lookups shared by the places that re-check access after it was granted. */
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, user } from "@repo/db/drizzle-schema-auth";

/** The id of `userId`'s membership of the workspace `organizationId` (`member.id`), or null. */
export const membershipIdOf = async (organizationId: string, userId: string) => {
  const membership = await db.query.member.findFirst({
    columns: { id: true },
    where: { organizationId, userId },
  });
  return membership?.id ?? null;
};

/** Whether `userId` currently belongs to the workspace `organizationId`. */
export const isWorkspaceMember = async (organizationId: string, userId: string) =>
  (await membershipIdOf(organizationId, userId)) !== null;

/** A ban as better-auth's admin plugin stores it on the user. */
interface BanState {
  banExpires: Date | null;
  banned: boolean | null;
}

/** Whether a ban is in force at `now`: banned, with no end or an end still ahead. */
export const isBanActive = ({ banExpires, banned }: BanState, now: Date) =>
  banned === true && (banExpires === null || banExpires > now);

/**
 * The role `userId` acts with in `organizationId` now, or null when they may not act there: not a
 * member, or under an active ban. One query, for the callers that act for a person without a
 * session (their copilot, the runs they started).
 */
export const standingRole = async (organizationId: string, userId: string) => {
  const [row] = await db
    .select({ banExpires: user.banExpires, banned: user.banned, role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)))
    .limit(1);
  return row === undefined || isBanActive(row, new Date()) ? null : row.role;
};

/**
 * Whether `userId` may act in `organizationId` now: a member who isn't under an active ban. What
 * runs a person (or their copilot) started, and their copilot itself, check before acting on.
 */
export const personHasStanding = async (organizationId: string, userId: string) =>
  (await standingRole(organizationId, userId)) !== null;
