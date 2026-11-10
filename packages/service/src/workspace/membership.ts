// A person's membership of a workspace, looked up by person.
import { db } from "@repo/db/drizzle-client";

export const membershipIdOf = async (organizationId: string, userId: string) => {
  const membership = await db.query.member.findFirst({
    columns: { id: true },
    where: { organizationId, userId },
  });
  return membership?.id ?? null;
};

export const isWorkspaceMember = async (organizationId: string, userId: string) =>
  (await membershipIdOf(organizationId, userId)) !== null;
