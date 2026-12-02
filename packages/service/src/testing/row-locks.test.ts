import "./test-env.ts";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import { z } from "zod";

import { alterSharedTable } from "./app-trigger.ts";
import { dbSuiteSkip } from "./db-suite.ts";
import { waiterOn } from "./row-locks.ts";
import { until } from "./timing.ts";
import { closeTestPools } from "./workspace.fixture.ts";

const pidsSchema = z.array(z.object({ pid: z.number() }));

describe("the row-lock harness", { skip: dbSuiteSkip }, () => {
  after(async () => {
    await closeTestPools();
  });

  test("names the row's waiter, not another suite's DDL queued on its table", async () => {
    const table = `public.test_rows_${randomBytes(4).toString("hex")}`;
    await db.$client.unsafe(
      `CREATE TABLE ${table} (id int PRIMARY KEY, n int NOT NULL); INSERT INTO ${table} VALUES (1, 0)`,
    );
    const writer = await db.$client.reserve();

    try {
      const [own] = pidsSchema.parse(await writer`SELECT pg_backend_pid() AS pid`);
      assert.ok(own);

      const { altering, found, writing } = await db.$client.begin(async (tx) => {
        await tx.unsafe(`SELECT id FROM ${table} WHERE id = 1 FOR NO KEY UPDATE`);
        const [held] = pidsSchema.parse(await tx`SELECT pg_backend_pid() AS pid`);
        assert.ok(held);

        const alter = alterSharedTable(`ALTER TABLE ${table} ADD COLUMN m int`);
        await until(async () => {
          const queued = pidsSchema.parse(
            await db.$client`SELECT pid FROM pg_stat_activity WHERE wait_event = 'relation' AND ${held.pid}::int = ANY(pg_blocking_pids(pid))`,
          );

          return queued.length > 0;
        }, "the DDL queues behind the row's holder");

        const write = writer.unsafe(`UPDATE ${table} SET n = 1 WHERE id = 1`).execute();

        return { altering: alter, found: await waiterOn(held.pid), writing: write };
      });

      await Promise.all([altering, writing]);
      assert.equal(found, own.pid);
    } finally {
      writer.release();
      await db.$client.unsafe(`DROP TABLE IF EXISTS ${table}`);
    }
  });
});
