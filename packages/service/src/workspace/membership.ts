import { db } from "@repo/db/drizzle-client";

export const membershipIdOf = async (organizationId: string, userId: string) => {
  const membership = await db.query.member.findFirst({
    columns: { id: true },
    where: { organizationId, userId },
  });

  return membership?.id ?? null;
};
