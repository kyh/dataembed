/**
 * Per-person limits on the procedures that send email, create workspaces, mint credentials, build
 * a sample, open a connection to a host the input names or run SQL; a per-credential limit on the requests
 * an API key or a connected app makes to `/api/mcp` and `/api/v1`, and a higher one per agent
 * session; and a per-client-IP limit on joining the waitlist, which anyone may. Counted in
 * Postgres, in the table better-auth keeps its own counters in (`rate_limit`, keyed `<ip>|<path>`
 * there and `person:<id>|<limit>`, `credential:<id>|<limit>`, `agent-session:<id>|<limit>` or
 * `ip:<ip>|<limit>` here), so every server instance shares them and a deploy doesn't reset them.
 * Each limit is a fixed window from the first call it counts (`last_request` holds when the
 * window started); calls past the limit are refused with TOO_MANY_REQUESTS until the window ends.
 */
import { randomUUID } from "node:crypto";

import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";
import { ORPCError } from "@orpc/server";

export interface RateLimit {
  /** What the counter is named after. */
  id: string;
  max: number;
  /** What a refused caller is told. */
  message: string;
  windowMs: number;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export const RATE_LIMITS = {
  /**
   * Requests one agent session's token makes to `/api/mcp`: above `credential`, since a session's
   * workflow fans out to many agents at once.
   */
  agentSession: {
    id: "agent-session.requests",
    max: 1200,
    message: "Too many requests from this agent session. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** `apiKeys.create`: each is a long-lived credential. */
  apiKeyCreate: {
    id: "api-keys.create",
    max: 20,
    message: "Too many API keys created in the last hour. Try again later.",
    windowMs: HOUR_MS,
  },
  /**
   * `dataSources.testConnection`, `create` and `updateConnection` together: each connects to a
   * host the input names, so the connector can't be driven as a port scanner.
   */
  connection: {
    id: "data-sources.connection",
    max: 30,
    message: "Too many connection attempts. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /**
   * Requests one credential (an API key, or a connected app's grant) makes to `/api/mcp` and
   * `/api/v1`.
   */
  credential: {
    id: "api.requests",
    max: 300,
    message: "Too many requests with this credential. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** `workspace.invite`: each sends an email. */
  invite: {
    id: "workspace.invite",
    max: 20,
    message: "Too many invitations sent in the last minute. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /**
   * `dataSources.createSample`: each can rebuild a schema on the sample server every workspace
   * shares.
   */
  sample: {
    id: "data-sources.sample",
    max: 10,
    message: "Too many sample databases made in the last hour. Try again later.",
    windowMs: HOUR_MS,
  },
  /**
   * `sql.query`, for the person a call acts for (signed in, or through any credential of theirs):
   * each opens a connection of its own to the customer's database.
   */
  sqlQuery: {
    id: "sql.query",
    max: 60,
    message: "Too many SQL queries in the last minute. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** `waitlist.join`, per client IP: anyone may call it, and each row is an email kept. */
  waitlistJoin: {
    id: "waitlist.join",
    max: 5,
    message: "Too many requests to join the waitlist. Try again later.",
    windowMs: HOUR_MS,
  },
  /** `workspace.create`. */
  workspaceCreate: {
    id: "workspace.create",
    max: 10,
    message: "Too many workspaces created in the last hour. Try again later.",
    windowMs: HOUR_MS,
  },
} as const satisfies Record<string, RateLimit>;

/**
 * Counts one call under `key` against `limit`, in one statement (concurrent calls each get their
 * own count): whether it is within the limit.
 */
const count = async (limit: RateLimit, key: string, now: number) => {
  const windowStartedBefore = now - limit.windowMs;
  const expired = sql`${rateLimit.lastRequest} <= ${windowStartedBefore}`;
  const [counted] = await db
    .insert(rateLimit)
    .values({ count: 1, id: randomUUID(), key, lastRequest: now })
    .onConflictDoUpdate({
      set: {
        count: sql`CASE WHEN ${expired} THEN 1 ELSE ${rateLimit.count} + 1 END`,
        lastRequest: sql`CASE WHEN ${expired} THEN ${now} ELSE ${rateLimit.lastRequest} END`,
      },
      target: rateLimit.key,
    })
    .returning({ count: rateLimit.count });
  return counted !== undefined && counted.count <= limit.max;
};

/** Counts one call under `key` against `limit`; throws TOO_MANY_REQUESTS past the limit. */
const take = async (limit: RateLimit, key: string, now: number) => {
  if (!(await count(limit, key, now))) {
    throw new ORPCError("TOO_MANY_REQUESTS", { message: limit.message });
  }
};

/**
 * Counts one call of `personId` against `limit`, and throws TOO_MANY_REQUESTS when it is past
 * the limit.
 */
export const takeRateLimit = (limit: RateLimit, personId: string, now = Date.now()) =>
  take(limit, `person:${personId}|${limit.id}`, now);

/**
 * Counts one call from the client at `ip` (as `client-ip.ts` reads it) against `limit`, for
 * calls nobody signed in makes; throws TOO_MANY_REQUESTS when it is past the limit.
 */
export const takeClientRateLimit = (limit: RateLimit, ip: string, now = Date.now()) =>
  take(limit, `ip:${ip}|${limit.id}`, now);

/** The counter of a credential's requests (`rate_limit.key`). */
export const credentialLimitKey = (credentialId: string) =>
  `credential:${credentialId}|${RATE_LIMITS.credential.id}`;

/**
 * Counts one request made with the credential `credentialId` (an API key's id, or a connected
 * app's consent id): whether it is within `RATE_LIMITS.credential`. The routes answer 429 with its
 * message when it isn't.
 */
export const countCredentialRequest = (credentialId: string, now = Date.now()) =>
  count(RATE_LIMITS.credential, credentialLimitKey(credentialId), now);

/** The counter of an agent session's requests (`rate_limit.key`). */
export const agentSessionLimitKey = (agentSessionId: string) =>
  `agent-session:${agentSessionId}|${RATE_LIMITS.agentSession.id}`;

/**
 * Counts one request made with agent session `agentSessionId`'s token: whether it is within
 * `RATE_LIMITS.agentSession`. `/api/mcp` answers 429 with its message when it isn't.
 */
export const countAgentSessionRequest = (agentSessionId: string, now = Date.now()) =>
  count(RATE_LIMITS.agentSession, agentSessionLimitKey(agentSessionId), now);
