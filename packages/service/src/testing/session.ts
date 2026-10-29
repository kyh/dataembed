/**
 * Test-only: a better-auth session as `getSession` returns it, without signing anyone in (no row
 * is stored unless a test stores one). Not imported by application code.
 */
import { randomUUID } from "node:crypto";

import type { Session } from "../auth/auth";

export const fakeSession = ({
  activeOrganizationId = null,
  id = randomUUID(),
  name = "Test User",
  userId,
}: {
  /** The workspace the session used last (the organization plugin's field); null for none yet. */
  activeOrganizationId?: string | null;
  id?: string;
  name?: string;
  userId: string;
}): Session => {
  const now = new Date();
  // The organization plugin's field isn't in better-auth's inferred session type.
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
