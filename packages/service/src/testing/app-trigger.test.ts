import "./test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { getManagedPool } from "../datasource/postgres/pool-cache";
import { alterSharedTable, withAppTrigger } from "./app-trigger";
import { dbSuiteSkip } from "./db-suite";
import { closeTestPools } from "./workspace-fixture";

/** How many functions of our database have `marker` in their body. */
const functionsMarked = async (marker: string) => {
  const [row] = await getManagedPool().unsafe(
    "SELECT count(*)::int AS count FROM pg_proc WHERE prosrc LIKE $1",
    [`%${marker}%`],
  );
  return Number(row?.count);
};

/**
 * The fault triggers other suites rely on: a DDL that loses a lock race is tried again, and a
 * trigger never outlives its call, whether its setup or its work failed (one left behind would
 * hold up or refuse every later write of its workspace).
 */
describe("the app-trigger harness", { skip: dbSuiteSkip }, () => {
  after(async () => {
    await closeTestPools();
  });

  test("a DDL picked to break a deadlock runs again", async () => {
    const attempts = `public.test_attempts_${randomBytes(4).toString("hex")}`;
    await getManagedPool().unsafe(`CREATE SEQUENCE ${attempts}`);
    try {
      // The first attempt loses a deadlock; a sequence keeps counting across rolled-back attempts.
      await alterSharedTable(
        `DO $$ BEGIN IF nextval('${attempts}') = 1 THEN RAISE EXCEPTION 'lost a deadlock' USING ERRCODE = '40P01'; END IF; END $$`,
      );
      const [row] = await getManagedPool().unsafe(`SELECT last_value::int AS n FROM ${attempts}`);
      assert.equal(row?.n, 2);
    } finally {
      await getManagedPool().unsafe(`DROP SEQUENCE IF EXISTS ${attempts}`);
    }
  });

  test("a setup that fails leaves no trigger or function behind", async () => {
    const marker = `marker_${randomBytes(4).toString("hex")}`;
    let ran = false;
    await assert.rejects(
      withAppTrigger(
        "record_event",
        randomUUID(),
        `PERFORM '${marker}';`,
        () => {
          ran = true;
          return Promise.resolve();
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
      withAppTrigger("record_event", randomUUID(), `PERFORM '${marker}';`, async () => {
        assert.equal(await functionsMarked(marker), 1);
        throw new Error("the work failed");
      }),
      /the work failed/u,
    );
    assert.equal(await functionsMarked(marker), 0);
  });
});
