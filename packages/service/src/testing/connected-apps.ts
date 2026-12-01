import { randomUUID } from "node:crypto";

import { SCOPES } from "@repo/contract/access";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { connectedApps, oauthClients } from "@repo/db/drizzle-schema-auth";

import type { RequestPrincipal } from "../orpc-context.ts";

/**
 * An app `owner` connected with every scope, as its requests carry it. `reconnect` puts the same
 * consent back once something revoked it; `remove` deletes its client.
 */
export const connectTestApp = async (
  owner: { userId: string; workspaceId: string },
  name: string,
) => {
  const { userId, workspaceId } = owner;
  const clientId = `client-${randomUUID()}`;
  const connectedAppId = randomUUID();
  await db.insert(oauthClients).values({
    clientId,
    id: randomUUID(),
    name,
    redirectUris: ["http://127.0.0.1/callback"],
  });

  const consent = {
    clientId,
    id: connectedAppId,
    scopes: [...SCOPES],
    userId,
    workspaceId,
  } satisfies typeof connectedApps.$inferInsert;

  await db.insert(connectedApps).values(consent);

  const principal = {
    grant: { connectedAppId, name, role: "owner", scope: "admin", userId, workspaceId },
    kind: "connected_app",
  } satisfies RequestPrincipal;

  const reconnect = async () => {
    await db.insert(connectedApps).values(consent).onConflictDoNothing();
  };

  const remove = async () => {
    await db.delete(oauthClients).where(eq(oauthClients.clientId, clientId));
  };

  return { connectedAppId, principal, reconnect, remove };
};
