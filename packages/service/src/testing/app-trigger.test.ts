import "./test-env.ts";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import { activity } from "@repo/db/drizzle-schema";

import { alterSharedTable, withAppTrigger } from "./app-trigger.ts";
import { dbSuiteSkip } from "./db-suite.ts";
import { closeTestPools } from "./workspace.fixture.ts";

const functionsMarked = async (marker: string) => {
  const [row] = await db.$client.unsafe(
    "SELECT count(*)::int AS count FROM pg_proc WHERE prosrc LIKE $1",
    [`%${marker}%`],
  );

  return Number(row?.count);
};

describe("the app-trigger harness", { skip: dbSuiteSkip }, () => {
  after(async () => {
    await closeTestPools();
  });

  test("a DDL picked to break a deadlock runs again", async () => {
    const attempts = `public.test_attempts_${randomBytes(4).toString("hex")}`;
    await db.$client.unsafe(`CREATE SEQUENCE ${attempts}`);

    try {
      await alterSharedTable(
        `DO $$ BEGIN IF nextval('${attempts}') = 1 THEN RAISE EXCEPTION 'lost a deadlock' USING ERRCODE = '40P01'; END IF; END $$`,
      );
      const [row] = await db.$client.unsafe(`SELECT last_value::int AS n FROM ${attempts}`);
      assert.equal(row?.n, 2);
    } finally {
      await db.$client.unsafe(`DROP SEQUENCE IF EXISTS ${attempts}`);
    }
  });

  test("a setup that fails leaves no trigger or function behind", async () => {
    const marker = `marker_${randomBytes(4).toString("hex")}`;
    let ran = false;
    await assert.rejects(
      withAppTrigger(
        activity,
        randomUUID(),
        `PERFORM '${marker}';`,
        async () => {
          ran = true;

          await Promise.resolve();
        },
        { when: "NEW.no_such_column = 1" },
      ),
      { code: "42703" },
    );
    assert.equal(ran, false);
    assert.equal(await functionsMarked(marker), 0);
  });

  test("the trigger is gone once its work fails", async () => {
    const marker = `marker_${randomBytes(4).toString("hex")}`;
    await assert.rejects(
      withAppTrigger(activity, randomUUID(), `PERFORM '${marker}';`, async () => {
        assert.equal(await functionsMarked(marker), 1);
        throw new Error("the work failed");
      }),
      /the work failed/u,
    );
    assert.equal(await functionsMarked(marker), 0);
  });
});
