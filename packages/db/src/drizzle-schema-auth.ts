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
} from "drizzle-orm/pg-core";

export const user = snakeCase.table.withRLS("user", {
  createdAt: timestamp()
    .$defaultFn(() => new Date())
    .notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean()
    .$defaultFn(() => false)
    .notNull(),
  id: text().primaryKey(),
  image: text(),
  name: text().notNull(),
  updatedAt: timestamp()
    .$defaultFn(() => new Date())
    .notNull(),
});

export const organization = snakeCase.table.withRLS("organization", {
  createdAt: timestamp().notNull(),
  id: text().primaryKey(),
  logo: text(),
  metadata: text(),
  name: text().notNull(),
  slug: text().notNull().unique(),
});

export const session = snakeCase.table.withRLS(
  "session",
  {
    /** Only picks where `/workspaces` opens: every page and call names its workspace itself. */
    activeOrganizationId: text(),
    createdAt: timestamp().notNull(),
    expiresAt: timestamp().notNull(),
    id: text().primaryKey(),
    ipAddress: text(),
    token: text().notNull().unique(),
    updatedAt: timestamp().notNull(),
    userAgent: text(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_userId_idx").on(table.userId)],
);

export const account = snakeCase.table.withRLS(
  "account",
  {
    accessToken: text(),
    accessTokenExpiresAt: timestamp(),
    accountId: text().notNull(),
    createdAt: timestamp().notNull(),
    id: text().primaryKey(),
    idToken: text(),
    password: text(),
    providerId: text().notNull(),
    refreshToken: text(),
    refreshTokenExpiresAt: timestamp(),
    scope: text(),
    updatedAt: timestamp().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("account_userId_idx").on(table.userId)],
);

export const verification = snakeCase.table.withRLS(
  "verification",
  {
    createdAt: timestamp()
      .$defaultFn(() => new Date())
      .notNull(),
    expiresAt: timestamp().notNull(),
    id: text().primaryKey(),
    identifier: text().notNull(),
    updatedAt: timestamp()
      .$defaultFn(() => new Date())
      .notNull(),
    value: text().notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const member = snakeCase.table.withRLS(
  "member",
  {
    createdAt: timestamp().notNull(),
    id: text().primaryKey(),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    role: text().default("member").notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("member_userId_idx").on(table.userId),
    uniqueIndex("member_org_user_uidx").on(table.organizationId, table.userId),
  ],
);

/** better-auth's words; `expired` is never stored, only read from `expires_at`. */
export const STORED_INVITATION_STATUSES = ["pending", "accepted", "rejected", "canceled"] as const;

export const invitation = snakeCase.table.withRLS(
  "invitation",
  {
    createdAt: timestamp().defaultNow().notNull(),
    email: text().notNull(),
    expiresAt: timestamp().notNull(),
    id: text().primaryKey(),
    inviterId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    role: text(),
    status: text({ enum: STORED_INVITATION_STATUSES }).default("pending").notNull(),
  },
  (table) => [
    index("invitation_organizationId_idx").on(table.organizationId),
    index("invitation_email_idx").on(table.email),
    index("invitation_inviterId_idx").on(table.inviterId),
    // WARNING: push never alters an existing check: a changed check needs a new name.
    check(
      "invitation_status_check",
      sql`${table.status} in ('pending', 'accepted', 'rejected', 'canceled')`,
    ),
  ],
);

export const rateLimit = snakeCase.table.withRLS("rate_limit", {
  count: integer().notNull(),
  id: text().primaryKey(),
  key: text().notNull().unique(),
  lastRequest: bigint({ mode: "number" }).notNull(),
});

export const apikey = snakeCase.table.withRLS(
  "apikey",
  {
    configId: text().notNull(),
    createdAt: timestamp().notNull(),
    enabled: boolean(),
    expiresAt: timestamp(),
    id: text().primaryKey(),
    /** The token's hash; the token itself is never stored. */
    key: text().notNull(),
    lastRefillAt: timestamp(),
    lastRequest: timestamp(),
    metadata: text(),
    name: text(),
    permissions: text(),
    prefix: text(),
    rateLimitEnabled: boolean(),
    rateLimitMax: integer(),
    rateLimitTimeWindow: integer(),
    referenceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    refillAmount: integer(),
    refillInterval: integer(),
    remaining: integer(),
    requestCount: integer(),
    start: text(),
    updatedAt: timestamp().notNull(),
  },
  (table) => [
    uniqueIndex("apikey_key_uidx").on(table.key),
    uniqueIndex("apikey_reference_id_uidx").on(table.referenceId, table.id),
    index("apikey_config_id_idx").on(table.configId),
  ],
);

export const oauthClient = snakeCase.table.withRLS(
  "oauth_client",
  {
    applicationType: text(),
    backchannelLogoutSessionRequired: boolean(),
    backchannelLogoutUri: text(),
    clientCredentialsScopes: text().array().default([]),
    /** `cimd` for a client verified through its client id metadata document; null for DCR. */
    clientDiscoveryId: text(),
    clientId: text().notNull().unique(),
    clientSecret: text(),
    contacts: text().array(),
    createdAt: timestamp(),
    disabled: boolean().default(false),
    dpopBoundAccessTokens: boolean().default(false),
    enableEndSession: boolean(),
    grantTypes: text().array(),
    icon: text(),
    id: text().primaryKey(),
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
    updatedAt: timestamp(),
    uri: text(),
    userId: text().references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("oauth_client_userId_idx").on(table.userId)],
);

export const oauthResource = snakeCase.table.withRLS("oauth_resource", {
  accessTokenTtl: integer(),
  allowedScopes: text().array(),
  createdAt: timestamp(),
  customClaims: jsonb(),
  disabled: boolean().default(false),
  dpopBoundAccessTokensRequired: boolean().default(false),
  id: text().primaryKey(),
  identifier: text().notNull().unique(),
  metadata: jsonb(),
  name: text().notNull(),
  policyVersion: integer().default(1),
  refreshTokenTtl: integer(),
  signingAlgorithm: text(),
  signingKeyId: text(),
  updatedAt: timestamp(),
});

export const oauthClientResource = snakeCase.table.withRLS(
  "oauth_client_resource",
  {
    clientId: text()
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    createdAt: timestamp(),
    id: text().primaryKey(),
    metadata: jsonb(),
    resourceId: text()
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_client_resource_resourceId_idx").on(table.resourceId),
    uniqueIndex("oauth_client_resource_client_resource_uidx").on(table.clientId, table.resourceId),
  ],
);

/** A person's grant to an app in one workspace (`reference_id`); revoking it deletes its tokens. */
export const oauthConsent = snakeCase.table.withRLS(
  "oauth_consent",
  {
    clientId: text()
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    createdAt: timestamp(),
    id: text().primaryKey(),
    referenceId: text().references(() => organization.id, { onDelete: "cascade" }),
    requestedUserInfoClaims: text().array(),
    resources: text().array(),
    scopes: text().array().notNull(),
    updatedAt: timestamp(),
    userId: text().references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_consent_clientId_idx").on(table.clientId),
    index("oauth_consent_userId_idx").on(table.userId),
    index("oauth_consent_referenceId_idx").on(table.referenceId),
    uniqueIndex("oauth_consent_reference_id_uidx").on(table.referenceId, table.id),
  ],
);

export const oauthRefreshToken = snakeCase.table.withRLS(
  "oauth_refresh_token",
  {
    authTime: timestamp(),
    authorizationCodeId: text(),
    clientId: text()
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    confirmation: jsonb(),
    createdAt: timestamp(),
    expiresAt: timestamp(),
    id: text().primaryKey(),
    referenceId: text().references(() => organization.id, { onDelete: "cascade" }),
    requestedUserInfoClaims: text().array(),
    resources: text().array(),
    revoked: timestamp(),
    rotatedAt: timestamp(),
    rotationReplayExpiresAt: timestamp(),
    rotationReplayResponse: text(),
    scopes: text().array().notNull(),
    sessionId: text().references(() => session.id, { onDelete: "set null" }),
    token: text().notNull().unique(),
    userId: text()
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

/** Hashed without their `deo_` prefix. */
export const oauthAccessToken = snakeCase.table.withRLS(
  "oauth_access_token",
  {
    authorizationCodeId: text(),
    clientId: text()
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    confirmation: jsonb(),
    createdAt: timestamp(),
    expiresAt: timestamp(),
    id: text().primaryKey(),
    referenceId: text().references(() => organization.id, { onDelete: "cascade" }),
    refreshId: text().references(() => oauthRefreshToken.id, { onDelete: "cascade" }),
    requestedUserInfoClaims: text().array(),
    resources: text().array(),
    revoked: timestamp(),
    scopes: text().array().notNull(),
    sessionId: text().references(() => session.id, { onDelete: "set null" }),
    token: text().unique(),
    userId: text().references(() => user.id, { onDelete: "cascade" }),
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
export const oauthClientAssertion = snakeCase.table.withRLS("oauth_client_assertion", {
  expiresAt: timestamp().notNull(),
  id: text().primaryKey(),
});
