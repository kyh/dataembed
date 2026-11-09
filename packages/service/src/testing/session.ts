import { randomUUID } from "node:crypto";

import type { Session } from "../auth/auth";

export const fakeSession = ({
  activeOrganizationId = null,
  id = randomUUID(),
  name = "Test User",
  userId,
}: {
  activeOrganizationId?: string | null;
  id?: string;
  name?: string;
  userId: string;
}): Session => {
  const now = new Date();
  const session = {
    activeOrganizationId,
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
    banned: false,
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
