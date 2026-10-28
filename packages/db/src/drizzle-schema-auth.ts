import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// NOTE: maintained by hand: @better-auth/cli (stuck at 1.4.21) drops the
// hand-added RLS, indexes and rate_limit table. The CLI emits none of the
// following, so keep them when reconciling against its output:
//   1. `pgTable.withRLS(...)` for every table — the public schema can be exposed
//      through PostgREST with the anon key, and without RLS these tables
//      (sessions, oauth tokens, password hashes) are world-readable.
//   2. The `index(...)` callbacks — every foreign key and every column
//      better-auth filters on is indexed here, not by the generator.

export const user = pgTable.withRLS("user", {
  banExpires: timestamp("ban_expires"),
  banReason: text("ban_reason"),
  banned: boolean("banned"),
  createdAt: timestamp("created_at")
    .$defaultFn(() => new Date())
    .notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified")
    .$defaultFn(() => false)
    .notNull(),
  id: text("id").primaryKey(),
  image: text("image"),
  name: text("name").notNull(),
  role: text("role"),
  updatedAt: timestamp("updated_at")
    .$defaultFn(() => new Date())
    .notNull(),
});

export const organization = pgTable.withRLS("organization", {
  createdAt: timestamp("created_at").notNull(),
  id: text("id").primaryKey(),
  logo: text("logo"),
  metadata: text("metadata"),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
});

export const session = pgTable.withRLS(
  "session",
  {
    activeOrganizationId: text("active_organization_id"),
    createdAt: timestamp("created_at").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    id: text("id").primaryKey(),
    impersonatedBy: text("impersonated_by"),
    ipAddress: text("ip_address"),
    /**
     * The workspace the person picked for the OAuth authorization in progress (`/oauth/workspace`),
     * read by the consent step and cleared after it (`auth/oauth.ts`). Never the active
     * workspace: a switch in another tab doesn't move a grant.
     */
    oauthWorkspaceId: text("oauth_workspace_id").references(() => organization.id, {
      onDelete: "set null",
    }),
    token: text("token").notNull().unique(),
    updatedAt: timestamp("updated_at").notNull(),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("session_userId_idx").on(table.userId),
    index("session_oauthWorkspaceId_idx").on(table.oauthWorkspaceId),
  ],
);

export const account = pgTable.withRLS(
  "account",
  {
    accessToken: text("access_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    accountId: text("account_id").notNull(),
    createdAt: timestamp("created_at").notNull(),
    id: text("id").primaryKey(),
    idToken: text("id_token"),
    password: text("password"),
    providerId: text("provider_id").notNull(),
    refreshToken: text("refresh_token"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    updatedAt: timestamp("updated_at").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("account_userId_idx").on(table.userId)],
);

export const verification = pgTable.withRLS(
  "verification",
  {
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
    value: text("value").notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const member = pgTable.withRLS(
  "member",
  {
    createdAt: timestamp("created_at").notNull(),
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    role: text("role").default("member").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("member_userId_idx").on(table.userId),
    // One membership per person and workspace: better-auth's invitation checks aren't atomic, so
    // two accepted invitations could otherwise add someone twice (and removing one would leave
    // them in). Hand-added, like every index here; it also serves lookups by workspace.
    uniqueIndex("member_org_user_uidx").on(table.organizationId, table.userId),
  ],
);

export const invitation = pgTable.withRLS(
  "invitation",
  {
    createdAt: timestamp("created_at").defaultNow().notNull(),
    email: text("email").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    id: text("id").primaryKey(),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    role: text("role"),
    status: text("status").default("pending").notNull(),
  },
  (table) => [
    index("invitation_organizationId_idx").on(table.organizationId),
    index("invitation_email_idx").on(table.email),
    index("invitation_inviterId_idx").on(table.inviterId),
  ],
);

// better-auth's database rate-limit store (rateLimit.storage = "database" in
// auth.ts). Keyed by IP+path; `key` is unique so the counter upsert is a single
// indexed lookup. Hand-added — the CLI regen emits this table without RLS, so
// keep it on `pgTable.withRLS` if you regenerate.
export const rateLimit = pgTable.withRLS("rate_limit", {
  count: integer("count").notNull(),
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// ─── OAuth for MCP clients (@better-auth/oauth-provider, @better-auth/cimd) ─────────────────────
// Mirrors the plugin's schema (`getAuthTables`, checked by the service's auth-tables test). Hand
// additions: RLS, the indexes, and `reference_id` → `organization.id` (ON DELETE CASCADE) on
// grants and tokens, so deleting a workspace deletes every grant made for it and its tokens.

/** An app registered dynamically (RFC 7591) or discovered from its client id metadata document. */
export const oauthClient = pgTable.withRLS(
  "oauth_client",
  {
    applicationType: text("application_type"),
    backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    clientCredentialsScopes: text("client_credentials_scopes").array().default([]),
    /** `cimd` for a client verified through its client id metadata document; null for DCR. */
    clientDiscoveryId: text("client_discovery_id"),
    clientId: text("client_id").notNull().unique(),
    clientSecret: text("client_secret"),
    contacts: text("contacts").array(),
    createdAt: timestamp("created_at"),
    disabled: boolean("disabled").default(false),
    dpopBoundAccessTokens: boolean("dpop_bound_access_tokens").default(false),
    enableEndSession: boolean("enable_end_session"),
    grantTypes: text("grant_types").array(),
    icon: text("icon"),
    id: text("id").primaryKey(),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    metadata: jsonb("metadata"),
    name: text("name"),
    policy: text("policy"),
    postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
    redirectUris: text("redirect_uris").array().notNull(),
    referenceId: text("reference_id"),
    requirePKCE: boolean("require_pkce"),
    responseTypes: text("response_types").array(),
    scopes: text("scopes").array(),
    skipConsent: boolean("skip_consent"),
    softwareId: text("software_id"),
    softwareStatement: text("software_statement"),
    softwareVersion: text("software_version"),
    subjectType: text("subject_type"),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    tos: text("tos"),
    updatedAt: timestamp("updated_at"),
    uri: text("uri"),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("oauth_client_userId_idx").on(table.userId)],
);

/** A protected resource tokens are issued for: `<origin>/api/mcp`. */
export const oauthResource = pgTable.withRLS("oauth_resource", {
  accessTokenTtl: integer("access_token_ttl"),
  allowedScopes: text("allowed_scopes").array(),
  createdAt: timestamp("created_at"),
  customClaims: jsonb("custom_claims"),
  disabled: boolean("disabled").default(false),
  dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required").default(false),
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  metadata: jsonb("metadata"),
  name: text("name").notNull(),
  policyVersion: integer("policy_version").default(1),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  updatedAt: timestamp("updated_at"),
});

/** Which resources a client may request tokens for. */
export const oauthClientResource = pgTable.withRLS(
  "oauth_client_resource",
  {
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    createdAt: timestamp("created_at"),
    id: text("id").primaryKey(),
    metadata: jsonb("metadata"),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_client_resource_resourceId_idx").on(table.resourceId),
    uniqueIndex("oauth_client_resource_client_resource_uidx").on(table.clientId, table.resourceId),
  ],
);

/**
 * A person's grant to an app in one workspace (`reference_id`): the scopes they allowed. The
 * connected apps list; revoking one deletes it with its tokens.
 */
export const oauthConsent = pgTable.withRLS(
  "oauth_consent",
  {
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    createdAt: timestamp("created_at"),
    id: text("id").primaryKey(),
    referenceId: text("reference_id").references(() => organization.id, { onDelete: "cascade" }),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    resources: text("resources").array(),
    scopes: text("scopes").array().notNull(),
    updatedAt: timestamp("updated_at"),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_consent_clientId_idx").on(table.clientId),
    index("oauth_consent_userId_idx").on(table.userId),
    index("oauth_consent_referenceId_idx").on(table.referenceId),
  ],
);

/** Opaque refresh tokens (hashed), rotated on use. */
export const oauthRefreshToken = pgTable.withRLS(
  "oauth_refresh_token",
  {
    authTime: timestamp("auth_time"),
    authorizationCodeId: text("authorization_code_id"),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    confirmation: jsonb("confirmation"),
    createdAt: timestamp("created_at"),
    expiresAt: timestamp("expires_at"),
    id: text("id").primaryKey(),
    referenceId: text("reference_id").references(() => organization.id, { onDelete: "cascade" }),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    resources: text("resources").array(),
    revoked: timestamp("revoked"),
    rotatedAt: timestamp("rotated_at"),
    rotationReplayExpiresAt: timestamp("rotation_replay_expires_at"),
    rotationReplayResponse: text("rotation_replay_response"),
    scopes: text("scopes").array().notNull(),
    sessionId: text("session_id").references(() => session.id, { onDelete: "set null" }),
    token: text("token").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_refresh_token_clientId_idx").on(table.clientId),
    index("oauth_refresh_token_sessionId_idx").on(table.sessionId),
    index("oauth_refresh_token_userId_idx").on(table.userId),
    index("oauth_refresh_token_authorizationCodeId_idx").on(table.authorizationCodeId),
    index("oauth_refresh_token_referenceId_idx").on(table.referenceId),
  ],
);

/** Opaque access tokens (hashed, `deo_` prefix not stored), each for one hour. */
export const oauthAccessToken = pgTable.withRLS(
  "oauth_access_token",
  {
    authorizationCodeId: text("authorization_code_id"),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    confirmation: jsonb("confirmation"),
    createdAt: timestamp("created_at"),
    expiresAt: timestamp("expires_at"),
    id: text("id").primaryKey(),
    referenceId: text("reference_id").references(() => organization.id, { onDelete: "cascade" }),
    refreshId: text("refresh_id").references(() => oauthRefreshToken.id, { onDelete: "cascade" }),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    resources: text("resources").array(),
    revoked: timestamp("revoked"),
    scopes: text("scopes").array().notNull(),
    sessionId: text("session_id").references(() => session.id, { onDelete: "set null" }),
    token: text("token").unique(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_access_token_clientId_idx").on(table.clientId),
    index("oauth_access_token_sessionId_idx").on(table.sessionId),
    index("oauth_access_token_userId_idx").on(table.userId),
    index("oauth_access_token_authorizationCodeId_idx").on(table.authorizationCodeId),
    index("oauth_access_token_refreshId_idx").on(table.refreshId),
    index("oauth_access_token_referenceId_idx").on(table.referenceId),
  ],
);

/** Single-use `private_key_jwt` assertion ids (the row id is their digest). */
export const oauthClientAssertion = pgTable.withRLS("oauth_client_assertion", {
  expiresAt: timestamp("expires_at").notNull(),
  id: text("id").primaryKey(),
});
