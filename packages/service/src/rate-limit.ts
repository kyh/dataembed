// Counted in Postgres, in better-auth's own `rate_limit` table, so every server instance shares the
// counters and a deploy doesn't reset them. Each limit is a fixed window from the first call it
// counts (`last_request` holds when the window started). Better-auth prunes rows older than its
// longest window, an hour (OAuth client registration): no window here may be longer.
import { randomUUID } from "node:crypto";

import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";
import { ORPCError } from "@orpc/server";

export interface RateLimit {
  id: string;
  max: number;
  message: string;
  windowMs: number;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export const RATE_LIMITS = {
  /** Above `credential`: a session's `fan_out` runs many copies of the agent at once. */
  agentSession: {
    id: "agent-session.requests",
    max: 1200,
    message: "Too many requests from this agent session. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** Each is a long-lived credential. */
  apiKeyCreate: {
    id: "api-keys.create",
    max: 20,
    message: "Too many API keys created in the last hour. Try again later.",
    windowMs: HOUR_MS,
  },
  /** Each connects to a host the input names: the connector mustn't be a port scanner. */
  connection: {
    id: "data-sources.connection",
    max: 30,
    message: "Too many connection attempts. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  credential: {
    id: "api.requests",
    max: 300,
    message: "Too many requests with this credential. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** Each sends an email. */
  invite: {
    id: "workspace.invite",
    max: 20,
    message: "Too many invitations sent in the last minute. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** Each can rebuild a schema on the sample server every workspace shares. */
  sample: {
    id: "data-sources.sample",
    max: 10,
    message: "Too many sample databases made in the last hour. Try again later.",
    windowMs: HOUR_MS,
  },
  /** Each opens a connection of its own to the customer's database. */
  sqlQuery: {
    id: "sql.query",
    max: 60,
    message: "Too many SQL queries in the last minute. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** Per client IP: anyone may call it, and each row is an email kept. */
  waitlistJoin: {
    id: "waitlist.join",
    max: 5,
    message: "Too many requests to join the waitlist. Try again later.",
    windowMs: HOUR_MS,
  },
  workspaceCreate: {
    id: "workspace.create",
    max: 10,
    message: "Too many workspaces created in the last hour. Try again later.",
    windowMs: HOUR_MS,
  },
} as const satisfies Record<string, RateLimit>;

/** One statement, so concurrent calls each get their own count. */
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

const take = async (limit: RateLimit, key: string, now: number) => {
  if (!(await count(limit, key, now))) {
    throw new ORPCError("TOO_MANY_REQUESTS", { message: limit.message });
  }
};

export const takeRateLimit = (limit: RateLimit, personId: string, now = Date.now()) =>
  take(limit, `person:${personId}|${limit.id}`, now);

export const takeClientRateLimit = (limit: RateLimit, ip: string, now = Date.now()) =>
  take(limit, `ip:${ip}|${limit.id}`, now);

export const credentialLimitKey = (credentialId: string) =>
  `credential:${credentialId}|${RATE_LIMITS.credential.id}`;

export const countCredentialRequest = (credentialId: string, now = Date.now()) =>
  count(RATE_LIMITS.credential, credentialLimitKey(credentialId), now);

export const agentSessionLimitKey = (agentSessionId: string) =>
  `agent-session:${agentSessionId}|${RATE_LIMITS.agentSession.id}`;

export const countAgentSessionRequest = (agentSessionId: string, now = Date.now()) =>
  count(RATE_LIMITS.agentSession, agentSessionLimitKey(agentSessionId), now);
