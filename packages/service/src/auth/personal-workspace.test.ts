// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";

import { getManagedPool } from "../datasource/pool-cache";
import { dbSuiteSkip } from "../testing/db-suite";
import { closeTestPools } from "../testing/workspace-fixture";
import { ensurePersonalMembership, PERSONAL_WORKSPACE_MAX_CREATING } from "./personal-workspace";

/**
 * Someone with no workspace gets one, made once, and a request that finds another process making
 * it waits for that one without holding the person's lock or a pooled connection: it picks up
 * the membership the other process made, or gives up with SERVICE_UNAVAILABLE.
 */
const userIds: string[] = [];
const organizationIds: string[] = [];

const aPerson = async () => {
  const id = randomUUID();
  await db.insert(user).values({ email: `${id}@example.com`, id, name: "Wanda Waiter" });
  userIds.push(id);
  return id;
};

/** Makes a workspace owned by `userId`, as `createWorkspace` would. */
const makeWorkspace = async (userId: string) => {
  const id = randomUUID();
  organizationIds.push(id);
  await db
    .insert(organization)
    .values({ createdAt: new Date(), id, name: "Made", slug: `personal-${id}` });
  await db
    .insert(member)
    .values({ createdAt: new Date(), id: randomUUID(), organizationId: id, role: "owner", userId });
  return { id };
};

/** Holds `userId`'s personal-workspace lock on a connection of another pool (another process). */
const holdLock = async (userId: string) => {
  const connection = await getManagedPool().reserve();
  await connection.unsafe("SELECT pg_advisory_lock(hashtext($1))", [
    `personal-workspace:${userId}`,
  ]);
  return {
    release: async () => {
      await connection.unsafe("SELECT pg_advisory_unlock(hashtext($1))", [
        `personal-workspace:${userId}`,
      ]);
      connection.release();
    },
  };
};

describe("a personal workspace for someone with none", { skip: dbSuiteSkip }, () => {
  after(async () => {
    await db.delete(organization).where(inArray(organization.id, organizationIds));
    await db.delete(user).where(inArray(user.id, userIds));
    await closeTestPools();
  });

  test("concurrent requests in one process create it once", async () => {
    const userId = await aPerson();
    let calls = 0;
    const create = async () => {
      calls += 1;
      return await makeWorkspace(userId);
    };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => ensurePersonalMembership(userId, create)),
    );
    assert.equal(calls, 1);
    assert.equal(new Set(results.map((row) => row.organizationId)).size, 1);
    assert.equal(results[0]?.role, "owner");
    // Settled requests don't linger: someone who has a workspace just gets it.
    const again = await ensurePersonalMembership(userId, create);
    assert.equal(again.organizationId, results[0]?.organizationId);
    assert.equal(calls, 1);
  });

  test("a request waits for the one another process is making, without holding a connection", async () => {
    const userId = await aPerson();
    const lock = await holdLock(userId);
    let calls = 0;
    const waiting = ensurePersonalMembership(userId, async () => {
      calls += 1;
      return await makeWorkspace(userId);
    });
    try {
      await sleep(300);
      // The waiter is between attempts: no app connection of it is stuck on the lock.
      const stuck = await db.execute(
        sql`SELECT count(*)::int AS "count" FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND wait_event = 'advisory' AND query LIKE '%personal-workspace%'`,
      );
      assert.deepEqual([...stuck], [{ count: 0 }]);
      // The other process finishes: its workspace is the one the waiter gets.
      const made = await makeWorkspace(userId);
      const membership = await waiting;
      assert.equal(membership.organizationId, made.id);
    } finally {
      await lock.release();
    }
    assert.equal(calls, 0, "the waiter never created one itself");
    const memberships = await db.select().from(member).where(eq(member.userId, userId));
    assert.equal(memberships.length, 1);
  });

  test("many people at once, more than the pool has connections, each get theirs", async () => {
    const people = await Promise.all(Array.from({ length: 14 }, () => aPerson()));
    const all = Promise.all(
      people.map((userId) => ensurePersonalMembership(userId, () => makeWorkspace(userId))),
    );
    const started = Date.now();
    await db.execute(sql`SELECT 1`);
    const bystanderMs = Date.now() - started;
    const memberships = await Promise.race([
      all,
      sleep(10_000).then(() => {
        throw new Error("The workspaces weren't made within 10 s.");
      }),
    ]);
    assert.ok(bystanderMs < 1000, `a bystander's query took ${bystanderMs} ms`);
    assert.equal(new Set(memberships.map((row) => row.organizationId)).size, people.length);
  });

  test("a request waiting for a creation slot gives up at its deadline too", async () => {
    // Two people's workspaces take a while to make: they hold both of the process's slots.
    const gate = new AbortController();
    const slow = await Promise.all(
      Array.from({ length: PERSONAL_WORKSPACE_MAX_CREATING }, () => aPerson()),
    );
    // A creation runs only while it holds a slot: once both run, both slots are taken.
    const bothRunning = new AbortController();
    let running = 0;
    const blocking = slow.map((userId) =>
      ensurePersonalMembership(userId, async () => {
        running += 1;
        if (running === slow.length) {
          bothRunning.abort();
        }
        if (!gate.signal.aborted) {
          await once(gate.signal, "abort");
        }
        return await makeWorkspace(userId);
      }),
    );
    if (!bothRunning.signal.aborted) {
      await once(bothRunning.signal, "abort");
    }
    const waiter = await aPerson();
    const started = Date.now();
    await assert.rejects(
      ensurePersonalMembership(waiter, () => makeWorkspace(waiter), { waitMs: 300 }),
      { code: "SERVICE_UNAVAILABLE", message: /still being set up/u },
    );
    const waited = Date.now() - started;
    assert.ok(waited < 1000, `gave up after ${waited} ms`);
    gate.abort();
    const made = await Promise.all(blocking);
    assert.deepEqual(
      made.map((membership) => membership.role),
      slow.map(() => "owner"),
    );
    const membership = await ensurePersonalMembership(waiter, () => makeWorkspace(waiter));
    assert.equal(membership.role, "owner");
  });

  test("a request whose lock stays taken gives up with SERVICE_UNAVAILABLE", async () => {
    const userId = await aPerson();
    const lock = await holdLock(userId);
    try {
      const started = Date.now();
      await assert.rejects(
        ensurePersonalMembership(userId, () => makeWorkspace(userId), { waitMs: 600 }),
        { code: "SERVICE_UNAVAILABLE", message: /still being set up/u },
      );
      assert.ok(Date.now() - started < 2000);
    } finally {
      await lock.release();
    }
    // Once the lock is free, the next request makes it.
    const membership = await ensurePersonalMembership(userId, () => makeWorkspace(userId));
    assert.equal(membership.role, "owner");
  });
});
