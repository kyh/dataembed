import { db } from "@repo/db/drizzle-client";

export const membershipIdOf = async (workspaceId: string, userId: string) => {
  const membership = await db.query.members.findFirst({
    columns: { id: true },
    where: { userId, workspaceId },
  });

  return membership?.id ?? null;
};
