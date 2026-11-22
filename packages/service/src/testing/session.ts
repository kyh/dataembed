import { randomUUID } from "node:crypto";

export const fakeSession = ({
  id = randomUUID(),
  lastWorkspaceId = null,
  name = "Test User",
  userId,
}: {
  id?: string;
  lastWorkspaceId?: string | null;
  name?: string;
  userId: string;
}) => {
  const now = new Date();

  const session = {
    activeOrganizationId: lastWorkspaceId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 60_000),
    id,
    ipAddress: null,
    token: id,
    updatedAt: now,
    userAgent: null,
    userId,
  };

  const user = {
    createdAt: now,
    email: `${userId}@example.com`,
    emailVerified: true,
    id: userId,
    image: null,
    name,
    updatedAt: now,
  };

  return { session, user };
};
