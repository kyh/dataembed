import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { objects } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { until } from "./timing";

const backendsOf = z.array(z.object({ pid: z.number() }));

export const backendOf = async (tx: DbExecutor) => {
  const [holder] = backendsOf.parse(await tx.execute(sql`SELECT pg_backend_pid() AS pid`));
  assert.ok(holder, "the transaction has a backend");

  return holder.pid;
};

export const holdObject = async (tx: DbExecutor, objectId: string) => {
  await tx
    .select({ id: objects.id })
    .from(objects)
    .where(eq(objects.id, objectId))
    .for("no key update");

  return backendOf(tx);
};

const waitersOn = async (pid: number) =>
  backendsOf.parse(
    await db.execute(
      sql`SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`,
    ),
  );

export const waiterOn = async (pid: number) => {
  await until(async () => {
    const waiters = await waitersOn(pid);

    return waiters.length > 0;
  }, "a transaction waits for the row");
  const [waiter] = await waitersOn(pid);
  assert.ok(waiter, "it waits until the row is let go");

  return waiter.pid;
};

/** Fails as soon as anything waits on `pid`, so work that would wait forever fails instead. */
export const noWaiterOn = async <T>(pid: number, work: Promise<T>) => {
  const settled = Promise.allSettled([work]).then(() => "settled" as const);

  const watch = async () => {
    // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
    while ((await Promise.race([settled, sleep(20, "running" as const)])) === "running") {
      // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
      assert.deepEqual(await waitersOn(pid), [], "nothing waits for the row");
    }
  };

  const [value] = await Promise.all([work, watch()]);

  return value;
};
