// For the places that re-check access after it was granted.
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, user } from "@repo/db/drizzle-schema-auth";

export const membershipIdOf = async (organizationId: string, userId: string) => {
  const membership = await db.query.member.findFirst({
    columns: { id: true },
    where: { organizationId, userId },
  });
  return membership?.id ?? null;
};

export const isWorkspaceMember = async (organizationId: string, userId: string) =>
  (await membershipIdOf(organizationId, userId)) !== null;

interface BanState {
  banExpires: Date | null;
  banned: boolean | null;
}

export const isBanActive = ({ banExpires, banned }: BanState, now: Date) =>
  banned === true && (banExpires === null || banExpires > now);

/** One query, for callers that act for a person without a session (their copilot). */
export const standingRole = async (organizationId: string, userId: string) => {
  const [row] = await db
    .select({ banExpires: user.banExpires, banned: user.banned, role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)))
    .limit(1);
  return row === undefined || isBanActive(row, new Date()) ? null : row.role;
};

export const personHasStanding = async (organizationId: string, userId: string) =>
  (await standingRole(organizationId, userId)) !== null;
