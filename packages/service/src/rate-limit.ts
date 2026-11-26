import { ORPCError } from "@orpc/server";
import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimits } from "@repo/db/drizzle-schema-auth";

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
  /** Per person: each is a model call the workspace pays for, and completion asks at every pause. */
  aiAssist: {
    id: "ai.assist",
    max: 240,
    message: "Too many AI requests in the last minute. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** Per automation: each call can start a run, which the workspace pays for. */
  automationHook: {
    id: "automations.hook",
    max: 60,
    message: "Too many calls to this webhook in the last minute. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** Each is a long-lived credential. */
  apiKeyCreate: {
    id: "api-keys.create",
    max: 20,
    message: "Too many API keys created in the last hour. Try again later.",
    windowMs: HOUR_MS,
  },
  /** Per bridge: every poll and every post of its computer, each one statement or two. */
  bridge: {
    id: "bridge.requests",
    max: 6000,
    message: "Too many requests from this bridge. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** Per client IP: each guesses at a code. */
  bridgeClaim: {
    id: "bridge.claim",
    max: 10,
    message: "Too many pairing attempts from this address. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /**
   * Per client IP: a computer asking, every few seconds, whether its pairing was confirmed. Its
   * secret can't be guessed, so this only spares our database.
   */
  bridgeClaimWait: {
    id: "bridge.claim-wait",
    max: 60,
    message: "Too many pairing checks from this address. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** Each mints a code that becomes a long-lived credential. */
  bridgePairing: {
    id: "bridges.pairing",
    max: 20,
    message: "Too many bridge pairing codes made in the last hour. Try again later.",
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
    id: "invitations.create",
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
  /** Per client IP: a password guess. */
  viewLinkUnlock: {
    id: "view-links.unlock",
    max: 10,
    message: "Too many passwords tried. Wait a minute and try again.",
    windowMs: MINUTE_MS,
  },
  /** Per client IP: each visit reads the customer's database. */
  viewLinkVisit: {
    id: "view-links.visit",
    max: 60,
    message: "Too many visits from this address. Wait a minute and try again.",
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
    id: "workspaces.create",
    max: 10,
    message: "Too many workspaces created in the last hour. Try again later.",
    windowMs: HOUR_MS,
  },
} as const satisfies Record<string, RateLimit>;

const count = async (limit: RateLimit, key: string, now: number, requests = 1) => {
  const windowStartedBefore = now - limit.windowMs;
  const expired = sql`${rateLimits.lastRequest} <= ${windowStartedBefore}`;

  const [counted] = await db
    .insert(rateLimits)
    .values({ count: requests, key, lastRequest: now })
    .onConflictDoUpdate({
      set: {
        count: sql`CASE WHEN ${expired} THEN ${requests} ELSE ${rateLimits.count} + ${requests} END`,
        lastRequest: sql`CASE WHEN ${expired} THEN ${now} ELSE ${rateLimits.lastRequest} END`,
      },
      target: rateLimits.key,
    })
    .returning({ count: rateLimits.count });

  return counted !== undefined && counted.count <= limit.max;
};

const take = async (limit: RateLimit, key: string, now: number) => {
  if (!(await count(limit, key, now))) {
    throw new ORPCError("TOO_MANY_REQUESTS", { message: limit.message });
  }
};

export const personLimitKey = (personId: string, limit: RateLimit) =>
  `person:${personId}|${limit.id}`;

export const takeRateLimit = async (limit: RateLimit, personId: string, now = Date.now()) => {
  await take(limit, personLimitKey(personId, limit), now);
};

export const clientLimitKey = (ip: string, limit: RateLimit) => `ip:${ip}|${limit.id}`;

/** Counts the call, answering false past the limit, for a caller that words the refusal itself. */
export const countClientRequest = async (limit: RateLimit, ip: string, now = Date.now()) =>
  await count(limit, clientLimitKey(ip, limit), now);

export const takeClientRateLimit = async (limit: RateLimit, ip: string, now = Date.now()) => {
  await take(limit, clientLimitKey(ip, limit), now);
};

/** Per bridge, whoever's computer it runs on. */
export const takeBridgeRateLimit = async (bridgeId: string, now = Date.now()) => {
  await take(RATE_LIMITS.bridge, `bridge:${bridgeId}|${RATE_LIMITS.bridge.id}`, now);
};

export const credentialLimitKey = (credentialId: string) =>
  `credential:${credentialId}|${RATE_LIMITS.credential.id}`;

export const countCredentialRequests = async (
  credentialId: string,
  requests = 1,
  now = Date.now(),
) => await count(RATE_LIMITS.credential, credentialLimitKey(credentialId), now, requests);

export const agentSessionLimitKey = (agentSessionId: string) =>
  `agent-session:${agentSessionId}|${RATE_LIMITS.agentSession.id}`;

export const countAgentSessionRequest = async (agentSessionId: string, now = Date.now()) =>
  await count(RATE_LIMITS.agentSession, agentSessionLimitKey(agentSessionId), now);
