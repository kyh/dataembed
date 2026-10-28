/**
 * A person left without any workspace (theirs was deleted, or they were removed from every one)
 * gets exactly one new personal workspace, however many requests ask for it at once, and nobody
 * waits for it while holding a connection of the app pool:
 *
 * - In one process, concurrent requests for the same person share one attempt.
 * - Across processes, an attempt is a short transaction that only TRIES the person's advisory
 *   lock. The holder re-checks for a membership and, finding none, creates the workspace
 *   (`createWorkspace`, on connections of its own, committed before the lock is released).
 *   Everyone else ends their transaction at once, so its connection goes back to the pool, then
 *   looks for the membership the holder is creating and retries after a short, jittered pause.
 *
 * Only the holder keeps a connection while the workspace is created, so the people waiting can't
 * take every connection the holder needs (the pool is small; waiting for the lock itself would
 * deadlock it). For the same reason at most `PERSONAL_WORKSPACE_MAX_CREATING` attempts (for
 * different people) are open at once in a process. Past `PERSONAL_WORKSPACE_WAIT_MS` (waiting for
 * one of those slots included) the request fails with SERVICE_UNAVAILABLE; requests that share
 * an attempt share its deadline. The one exception is the lock holder's own `create`, which
 * isn't cut short: the workspace it is making is what everyone waits for.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import type { DbExecutor } from "../crm/db-executor";
import { createSemaphore } from "../crm/semaphore";

/** A membership the session acts through. */
interface PersonalMembership {
  organizationId: string;
  role: string;
}

/** How long a request waits for another one (in another process) to create the workspace. */
const PERSONAL_WORKSPACE_WAIT_MS = 15_000;
/**
 * Attempts open at once in this process. Each holds a connection and its workspace's creation
 * needs another, so this many people at once leave most of the app pool (10) to everyone else.
 */
export const PERSONAL_WORKSPACE_MAX_CREATING = 2;
/** Pause between attempts while another process holds the lock: a base plus random jitter. */
const RETRY_BASE_MS = 100;
const RETRY_JITTER_MS = 150;

const lockResultSchema = z.object({ locked: z.boolean() });

const openAttempts = createSemaphore(PERSONAL_WORKSPACE_MAX_CREATING);

/** The person's oldest membership, if any. */
const oldestMembership = (executor: DbExecutor, userId: string) =>
  executor.query.member.findFirst({
    columns: { organizationId: true, role: true },
    orderBy: { createdAt: "asc", id: "asc" },
    where: { userId },
  });

/**
 * One attempt under the person's lock: their oldest membership, or the one `create` makes when
 * they have none. Null when another transaction holds the lock; the transaction then ends at once.
 */
const attemptLocked = (userId: string, create: () => Promise<{ id: string }>) =>
  db.transaction(async (tx): Promise<PersonalMembership | null> => {
    const [row] = await tx.execute(
      sql`SELECT pg_try_advisory_xact_lock(hashtext(${`personal-workspace:${userId}`})) AS "locked"`,
    );
    if (!lockResultSchema.parse(row).locked) {
      return null;
    }
    const existing = await oldestMembership(tx, userId);
    if (existing) {
      return existing;
    }
    const created = await create();
    return (await oldestMembership(tx, userId)) ?? { organizationId: created.id, role: "owner" };
  });

const stillSettingUp = () =>
  new ORPCError("SERVICE_UNAVAILABLE", {
    message: "Your workspace is still being set up. Reload the page in a moment.",
  });

const provision = async (
  userId: string,
  create: () => Promise<{ id: string }>,
  waitMs: number,
): Promise<PersonalMembership> => {
  const giveUpAt = Date.now() + waitMs;
  for (;;) {
    // Waiting for a slot counts against the deadline too.
    const signal = AbortSignal.timeout(Math.max(0, giveUpAt - Date.now()));
    let held: PersonalMembership | null;
    try {
      held = await openAttempts.use(() => attemptLocked(userId, create), { signal });
    } catch (error) {
      if (signal.aborted && error === signal.reason) {
        throw stillSettingUp();
      }
      throw error;
    }
    if (held) {
      return held;
    }
    // Another process holds the lock: it is creating the workspace, or just found one.
    const existing = await oldestMembership(db, userId);
    if (existing) {
      return existing;
    }
    if (Date.now() >= giveUpAt) {
      throw stillSettingUp();
    }
    await sleep(RETRY_BASE_MS + Math.random() * RETRY_JITTER_MS);
  }
};

const inFlight = new Map<string, Promise<PersonalMembership>>();

const provisionShared = async (
  userId: string,
  create: () => Promise<{ id: string }>,
  waitMs: number,
) => {
  try {
    return await provision(userId, create, waitMs);
  } finally {
    inFlight.delete(userId);
  }
};

/**
 * The oldest membership of `userId`, or — when they have none — the one `create` makes (see the
 * module comment). Someone who has a membership gets it from one query, without the lock.
 * `create` makes the workspace and its owner membership, on connections of its own; it runs at
 * most once at a time per person, across processes.
 */
export const ensurePersonalMembership = async (
  userId: string,
  create: () => Promise<{ id: string }>,
  { waitMs = PERSONAL_WORKSPACE_WAIT_MS }: { waitMs?: number } = {},
): Promise<PersonalMembership> => {
  const existing = await oldestMembership(db, userId);
  if (existing) {
    return existing;
  }
  const pending = inFlight.get(userId);
  if (pending) {
    return await pending;
  }
  const started = provisionShared(userId, create, waitMs);
  inFlight.set(userId, started);
  return await started;
};
