import type { ApiKeyOptions } from "@better-auth/api-key";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import type { OAuthOptions } from "@better-auth/oauth-provider";
import { db } from "@repo/db/drizzle-client";
import type { BetterAuthOptions } from "better-auth";
import type { OrganizationOptions } from "better-auth/plugins";

/**
 * Both instances (people's and API keys') share this adapter, these id rules and the schema maps
 * below: each checks only the tables its own plugins write, and they must agree on the ones they
 * share.
 */
export const authDatabase = () => drizzleAdapter(db, { provider: "pg", usePlural: true });

/** `advanced.database`: every id is a uuid, which Postgres mints from the column's default. */
export const advancedDatabase = { generateId: "uuid" } satisfies NonNullable<
  BetterAuthOptions["advanced"]
>["database"];

export const workspaceSchema = {
  invitation: { fields: { organizationId: "workspaceId" } },
  member: { fields: { organizationId: "workspaceId" } },
  organization: {
    additionalFields: { aiModel: { input: false, required: false, type: "string" } },
    modelName: "workspace",
  },
  session: { fields: { activeOrganizationId: "activeWorkspaceId" } },
} satisfies OrganizationOptions["schema"];

export const apiKeySchema = {
  apikey: { fields: { referenceId: "workspaceId" }, modelName: "apiKey" },
} satisfies ApiKeyOptions["schema"];

export const oauthProviderSchema = {
  oauthAccessToken: { fields: { referenceId: "workspaceId", revoked: "revokedAt" } },
  oauthConsent: { fields: { referenceId: "workspaceId" }, modelName: "connectedApp" },
  oauthRefreshToken: { fields: { referenceId: "workspaceId", revoked: "revokedAt" } },
} satisfies OAuthOptions["schema"];

/** better-auth's session keeps its own name for `active_workspace_id`. */
export const lastWorkspaceIdOf = (session: { activeOrganizationId?: string | null }) =>
  session.activeOrganizationId ?? null;
