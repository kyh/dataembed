/** Membership lookups shared by the places that re-check access after it was granted. */
import { db } from "@repo/db/drizzle-client";

/** Whether `userId` currently belongs to the workspace `organizationId`. */
export const isWorkspaceMember = async (organizationId: string, userId: string) => {
  const membership = await db.query.member.findFirst({
    columns: { id: true },
    where: { organizationId, userId },
  });
  return membership !== undefined;
};
