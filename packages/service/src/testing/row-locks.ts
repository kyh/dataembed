import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { objects } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { until } from "./timing.ts";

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

  return await backendOf(tx);
};

const waitersOn = async (pid: number) =>
  backendsOf.parse(
    await db.execute(
      sql`SELECT pid FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND wait_event IN ('transactionid', 'tuple') AND ${pid}::int = ANY(pg_blocking_pids(pid))`,
    ),
  );

/**
 * The backend waiting on a row `pid` holds. A wait on the table itself isn't one: another suite's
 * DDL on a shared table (`alterSharedTable`) can queue behind `pid`, then give up and retry.
 */
export const waiterOn = async (pid: number) => {
  let waiting: number | undefined;
  await until(async () => {
    const [waiter] = await waitersOn(pid);
    waiting = waiter?.pid;

    return waiting !== undefined;
  }, "a transaction waits for the row");
  assert.ok(waiting !== undefined, "it waits until the row is let go");

  return waiting;
};

/** Fails as soon as anything waits on `pid`, so work that would wait forever fails instead. */
export const noWaiterOn = async <T>(pid: number, work: Promise<T>) => {
  const settled = Promise.allSettled([work]).then(() => "settled" as const);

  const watch = async () => {
    if ((await Promise.race([settled, sleep(20, "running" as const)])) === "settled") {
      return;
    }

    assert.deepEqual(await waitersOn(pid), [], "nothing waits for the row");
    await watch();
  };

  const [value] = await Promise.all([work, watch()]);

  return value;
};
