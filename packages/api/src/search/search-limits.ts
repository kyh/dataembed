import { createHash } from "node:crypto";

import { and, gte, isNull, sql } from "drizzle-orm";

import type { Db } from "@repo/db/drizzle-client";
import { searchSessions } from "@repo/db/drizzle-schema";

export type SearchCaps = {
  maxQueries: number;
  maxResults: number;
  maxCriteria: number;
  maxEnrichments: number;
};

const intFromEnv = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const getCaps = (isAuthenticated: boolean): SearchCaps =>
  isAuthenticated
    ? {
        maxQueries: intFromEnv("SEARCH_MAX_QUERIES", 6),
        maxResults: intFromEnv("SEARCH_MAX_RESULTS", 25),
        maxCriteria: 5,
        maxEnrichments: 6,
      }
    : {
        maxQueries: intFromEnv("SEARCH_ANON_MAX_QUERIES", 3),
        maxResults: intFromEnv("SEARCH_ANON_MAX_RESULTS", 10),
        maxCriteria: 5,
        maxEnrichments: 6,
      };

const ANON_SESSIONS_PER_HOUR = intFromEnv("SEARCH_ANON_SESSIONS_PER_HOUR", 3);

export const hashClientIp = (ip: string): string => {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) {
    throw new Error("BETTER_AUTH_SECRET must be set to hash client IPs");
  }
  return createHash("sha256").update(`${ip}:${secret}`).digest("hex");
};

/**
 * Cheap DB-only rate limit for anonymous session creation: count recent
 * anonymous sessions carrying the same hashed IP in metadata.
 */
export const isAnonymousCreateAllowed = async (db: Db, ipHash: string): Promise<boolean> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(searchSessions)
    .where(
      and(
        isNull(searchSessions.userId),
        gte(searchSessions.createdAt, oneHourAgo),
        sql`${searchSessions.metadata} ->> 'ipHash' = ${ipHash}`,
      ),
    );

  const count = rows[0]?.count ?? 0;
  return count < ANON_SESSIONS_PER_HOUR;
};
