import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { baseColumns } from "./base-columns";

export const users = snakeCase.table.withRLS("users", {
  ...baseColumns,
  email: text().notNull().unique(),
  emailVerified: boolean()
    .$defaultFn(() => false)
    .notNull(),
  image: text(),
  name: text().notNull(),
});

export const workspaces = snakeCase.table.withRLS("workspaces", {
  ...baseColumns,
  /** An AI Gateway model id for its agents; null runs the deployment's default. */
  aiModel: text(),
  logo: text(),
  metadata: text(),
  name: text().notNull(),
  slug: text().notNull().unique(),
});

export const sessions = snakeCase.table.withRLS(
  "sessions",
  {
    ...baseColumns,
    /** Only picks where `/workspaces` opens: every page and call names its workspace itself. */
    activeWorkspaceId: uuid(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ipAddress: text(),
    token: text().notNull().unique(),
    userAgent: text(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_userId_idx").on(table.userId)],
);

export const accounts = snakeCase.table.withRLS(
  "accounts",
  {
    ...baseColumns,
    accessToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    accountId: text().notNull(),
    idToken: text(),
    password: text(),
    providerId: text().notNull(),
    refreshToken: text(),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [index("account_userId_idx").on(table.userId)],
);

export const verifications = snakeCase.table.withRLS(
  "verifications",
  {
    createdAt: timestamp({ withTimezone: true })
      .$defaultFn(() => new Date())
      .notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    id: uuid().defaultRandom().primaryKey(),
    identifier: text().notNull(),
    updatedAt: timestamp({ withTimezone: true })
      .$defaultFn(() => new Date())
      .notNull(),
    value: text().notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const members = snakeCase.table.withRLS(
  "members",
  {
    ...baseColumns,
    role: text().default("member").notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("member_userId_idx").on(table.userId),
    uniqueIndex("member_org_user_uidx").on(table.workspaceId, table.userId),
  ],
);

/** better-auth's words; `expired` is never stored, only read from `expires_at`. */
export const STORED_INVITATION_STATUSES = ["pending", "accepted", "rejected", "canceled"] as const;

export const invitations = snakeCase.table.withRLS(
  "invitations",
  {
    ...baseColumns,
    email: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    inviterId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text(),
    status: text({ enum: STORED_INVITATION_STATUSES }).default("pending").notNull(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("invitation_organizationId_idx").on(table.workspaceId),
    index("invitation_email_idx").on(table.email),
    index("invitation_inviterId_idx").on(table.inviterId),
    // WARNING: push never alters an existing check: a changed check needs a new name.
    check(
      "invitations_status_check",
      sql`${table.status} in ('pending', 'accepted', 'rejected', 'canceled')`,
    ),
  ],
);

export const rateLimits = snakeCase.table.withRLS("rate_limits", {
  count: integer().notNull(),
  id: uuid().defaultRandom().primaryKey(),
  key: text().notNull().unique(),
  lastRequest: bigint({ mode: "number" }).notNull(),
});

export const apiKeys = snakeCase.table.withRLS(
  "api_keys",
  {
    ...baseColumns,
    configId: text().notNull(),
    enabled: boolean(),
    expiresAt: timestamp({ withTimezone: true }),
    /** The token's hash; the token itself is never stored. */
    key: text().notNull(),
    lastRefillAt: timestamp({ withTimezone: true }),
    lastRequest: timestamp({ withTimezone: true }),
    metadata: text(),
    name: text(),
    permissions: text(),
    prefix: text(),
    rateLimitEnabled: boolean(),
    rateLimitMax: integer(),
    rateLimitTimeWindow: integer(),
    refillAmount: integer(),
    refillInterval: integer(),
    remaining: integer(),
    requestCount: integer(),
    start: text(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("apikey_key_uidx").on(table.key),
    uniqueIndex("apikey_reference_id_uidx").on(table.workspaceId, table.id),
    index("apikey_config_id_idx").on(table.configId),
  ],
);

export const oauthClients = snakeCase.table.withRLS(
  "oauth_clients",
  {
    ...baseColumns,
    applicationType: text(),
    backchannelLogoutSessionRequired: boolean(),
    backchannelLogoutUri: text(),
    clientCredentialsScopes: text().array().default([]),
    /** `cimd` for a client verified through its client id metadata document; null for DCR. */
    clientDiscoveryId: text(),
    clientId: text().notNull().unique(),
    clientSecret: text(),
    contacts: text().array(),
    disabled: boolean().default(false),
    dpopBoundAccessTokens: boolean().default(false),
    enableEndSession: boolean(),
    grantTypes: text().array(),
    icon: text(),
    jwks: text(),
    jwksUri: text(),
    metadata: jsonb(),
    name: text(),
    policy: text(),
    postLogoutRedirectUris: text().array(),
    redirectUris: text().array().notNull(),
    referenceId: text(),
    requirePKCE: boolean(),
    responseTypes: text().array(),
    scopes: text().array(),
    skipConsent: boolean(),
    softwareId: text(),
    softwareStatement: text(),
    softwareVersion: text(),
    subjectType: text(),
    tokenEndpointAuthMethod: text(),
    tos: text(),
    uri: text(),
    userId: uuid().references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [index("oauth_client_userId_idx").on(table.userId)],
);

export const oauthResources = snakeCase.table.withRLS("oauth_resources", {
  ...baseColumns,
  accessTokenTtl: integer(),
  allowedScopes: text().array(),
  customClaims: jsonb(),
  disabled: boolean().default(false),
  dpopBoundAccessTokensRequired: boolean().default(false),
  identifier: text().notNull().unique(),
  metadata: jsonb(),
  name: text().notNull(),
  policyVersion: integer().default(1),
  refreshTokenTtl: integer(),
  signingAlgorithm: text(),
  signingKeyId: text(),
});

export const oauthClientResources = snakeCase.table.withRLS(
  "oauth_client_resources",
  {
    ...baseColumns,
    clientId: text()
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    metadata: jsonb(),
    resourceId: text()
      .notNull()
      .references(() => oauthResources.identifier, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_client_resource_resourceId_idx").on(table.resourceId),
    uniqueIndex("oauth_client_resource_client_resource_uidx").on(table.clientId, table.resourceId),
  ],
);

/** A person's grant to an app in one workspace; revoking it deletes its tokens. */
export const connectedApps = snakeCase.table.withRLS(
  "connected_apps",
  {
    ...baseColumns,
    clientId: text()
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    requestedUserInfoClaims: text().array(),
    resources: text().array(),
    scopes: text().array().notNull(),
    userId: uuid().references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid().references(() => workspaces.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_consent_clientId_idx").on(table.clientId),
    index("oauth_consent_userId_idx").on(table.userId),
    index("oauth_consent_referenceId_idx").on(table.workspaceId),
    uniqueIndex("oauth_consent_reference_id_uidx").on(table.workspaceId, table.id),
  ],
);

export const oauthRefreshTokens = snakeCase.table.withRLS(
  "oauth_refresh_tokens",
  {
    ...baseColumns,
    authTime: timestamp({ withTimezone: true }),
    authorizationCodeId: text(),
    clientId: text()
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    confirmation: jsonb(),
    expiresAt: timestamp({ withTimezone: true }),
    requestedUserInfoClaims: text().array(),
    resources: text().array(),
    revokedAt: timestamp({ withTimezone: true }),
    rotatedAt: timestamp({ withTimezone: true }),
    rotationReplayExpiresAt: timestamp({ withTimezone: true }),
    rotationReplayResponse: text(),
    scopes: text().array().notNull(),
    sessionId: uuid().references(() => sessions.id, { onDelete: "set null" }),
    token: text().notNull().unique(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid().references(() => workspaces.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_refresh_token_clientId_idx").on(table.clientId),
    index("oauth_refresh_token_sessionId_idx").on(table.sessionId),
    index("oauth_refresh_token_userId_idx").on(table.userId),
    index("oauth_refresh_token_authorizationCodeId_idx").on(table.authorizationCodeId),
    index("oauth_refresh_token_referenceId_idx").on(table.workspaceId),
  ],
);

/** Hashed without their `deo_` prefix. */
export const oauthAccessTokens = snakeCase.table.withRLS(
  "oauth_access_tokens",
  {
    ...baseColumns,
    authorizationCodeId: text(),
    clientId: text()
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    confirmation: jsonb(),
    expiresAt: timestamp({ withTimezone: true }),
    refreshId: uuid().references(() => oauthRefreshTokens.id, { onDelete: "cascade" }),
    requestedUserInfoClaims: text().array(),
    resources: text().array(),
    revokedAt: timestamp({ withTimezone: true }),
    scopes: text().array().notNull(),
    sessionId: uuid().references(() => sessions.id, { onDelete: "set null" }),
    token: text().unique(),
    userId: uuid().references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid().references(() => workspaces.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_access_token_clientId_idx").on(table.clientId),
    index("oauth_access_token_sessionId_idx").on(table.sessionId),
    index("oauth_access_token_userId_idx").on(table.userId),
    index("oauth_access_token_authorizationCodeId_idx").on(table.authorizationCodeId),
    index("oauth_access_token_refreshId_idx").on(table.refreshId),
    index("oauth_access_token_referenceId_idx").on(table.workspaceId),
  ],
);

/** Single-use `private_key_jwt` assertion ids (the row id is their digest). */
export const oauthClientAssertions = snakeCase.table.withRLS("oauth_client_assertions", {
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  id: uuid().defaultRandom().primaryKey(),
});
