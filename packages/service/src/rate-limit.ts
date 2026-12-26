import { ORPCError } from "@orpc/server";
import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimits } from "@repo/db/drizzle-schema-auth";

type RateLimitSubject =
  | "address"
  | "agentSession"
  | "automation"
  | "bridge"
  | "credential"
  | "person";

/** A limit, and the subject it counts per: its counter's key is built from that subject alone. */
export interface RateLimit<Per extends RateLimitSubject = RateLimitSubject> {
  id: string;
  max: number;
  message: string;
  per: Per;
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
    per: "agentSession",
    windowMs: MINUTE_MS,
  },
  /** Each is a model call the workspace pays for, and completion asks at every pause. */
  aiAssist: {
    id: "ai.assist",
    max: 240,
    message: "Too many AI requests in the last minute. Wait a minute and try again.",
    per: "person",
    windowMs: MINUTE_MS,
  },
  /** Each call can start a run, which the workspace pays for. */
  automationHook: {
    id: "automations.hook",
    max: 60,
    message: "Too many calls to this webhook in the last minute. Wait a minute and try again.",
    per: "automation",
    windowMs: MINUTE_MS,
  },
  /** Each is a long-lived credential. */
  apiKeyCreate: {
    id: "api-keys.create",
    max: 20,
    message: "Too many API keys created in the last hour. Try again later.",
    per: "person",
    windowMs: HOUR_MS,
  },
  /** Every poll and every post of its computer, each one statement or two. */
  bridge: {
    id: "bridge.requests",
    max: 6000,
    message: "Too many requests from this bridge. Wait a minute and try again.",
    per: "bridge",
    windowMs: MINUTE_MS,
  },
  /** Each guesses at a code. */
  bridgeClaim: {
    id: "bridge.claim",
    max: 10,
    message: "Too many pairing attempts from this address. Wait a minute and try again.",
    per: "address",
    windowMs: MINUTE_MS,
  },
  /**
   * A computer asking, every few seconds, whether its pairing was confirmed. Its
   * secret can't be guessed, so this only spares our database.
   */
  bridgeClaimWait: {
    id: "bridge.claim-wait",
    max: 60,
    message: "Too many pairing checks from this address. Wait a minute and try again.",
    per: "address",
    windowMs: MINUTE_MS,
  },
  /** Each mints a code that becomes a long-lived credential. */
  bridgePairing: {
    id: "bridges.pairing",
    max: 20,
    message: "Too many bridge pairing codes made in the last hour. Try again later.",
    per: "person",
    windowMs: HOUR_MS,
  },
  /** Each connects to a host the input names: the connector mustn't be a port scanner. */
  connection: {
    id: "data-sources.connection",
    max: 30,
    message: "Too many connection attempts. Wait a minute and try again.",
    per: "person",
    windowMs: MINUTE_MS,
  },
  credential: {
    id: "api.requests",
    max: 300,
    message: "Too many requests with this credential. Wait a minute and try again.",
    per: "credential",
    windowMs: MINUTE_MS,
  },
  /** Each sends an email. */
  invite: {
    id: "invitations.create",
    max: 20,
    message: "Too many invitations sent in the last minute. Wait a minute and try again.",
    per: "person",
    windowMs: MINUTE_MS,
  },
  /** Each can rebuild a schema on the demo server every workspace shares. */
  demo: {
    id: "data-sources.demo",
    max: 10,
    message: "Too many demo databases made in the last hour. Try again later.",
    per: "person",
    windowMs: HOUR_MS,
  },
  /** Each opens a connection of its own to the customer's database. */
  sqlQuery: {
    id: "sql.query",
    max: 60,
    message: "Too many SQL queries in the last minute. Wait a minute and try again.",
    per: "person",
    windowMs: MINUTE_MS,
  },
  /** Each is a password guess. */
  viewLinkUnlock: {
    id: "view-links.unlock",
    max: 10,
    message: "Too many passwords tried. Wait a minute and try again.",
    per: "address",
    windowMs: MINUTE_MS,
  },
  /** Each visit reads the customer's database. */
  viewLinkVisit: {
    id: "view-links.visit",
    max: 60,
    message: "Too many visits from this address. Wait a minute and try again.",
    per: "address",
    windowMs: MINUTE_MS,
  },
  /** Each call of a page of the public demo, which anyone opens: a page makes about a dozen. */
  visitor: {
    id: "public-demo.requests",
    max: 600,
    message: "Too many requests from this address. Wait a minute and try again.",
    per: "address",
    windowMs: MINUTE_MS,
  },
  /** Each is a turn of the demo's copilot, which we pay for. */
  visitorAsk: {
    id: "public-demo.ask",
    max: 30,
    message: "You've asked the demo's copilot a lot in the last hour. Try again later.",
    per: "address",
    windowMs: HOUR_MS,
  },
  /** Anyone may call it, and each row is an email kept. */
  waitlistJoin: {
    id: "waitlist.join",
    max: 5,
    message: "Too many requests to join the waitlist. Try again later.",
    per: "address",
    windowMs: HOUR_MS,
  },
  workspaceCreate: {
    id: "workspaces.create",
    max: 10,
    message: "Too many workspaces created in the last hour. Try again later.",
    per: "person",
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

/** The counter's key: the subject the limit counts per, then the limit. */
export const rateLimitKey = <Per extends RateLimitSubject>(
  limit: RateLimit<Per>,
  subject: Record<NoInfer<Per>, string>,
) => `${limit.per}:${subject[limit.per]}|${limit.id}`;

/** Counts the call, answering false past the limit, for a caller that words the refusal itself. */
export const countRateLimit = async <Per extends RateLimitSubject>(
  limit: RateLimit<Per>,
  subject: Record<NoInfer<Per>, string>,
  requests = 1,
  now = Date.now(),
) => await count(limit, rateLimitKey(limit, subject), now, requests);

/** Counts the call, throwing `TOO_MANY_REQUESTS` with the limit's message past it. */
export const takeRateLimit = async <Per extends RateLimitSubject>(
  limit: RateLimit<Per>,
  subject: Record<NoInfer<Per>, string>,
  now = Date.now(),
) => {
  if (!(await count(limit, rateLimitKey(limit, subject), now))) {
    throw new ORPCError("TOO_MANY_REQUESTS", { message: limit.message });
  }
};
