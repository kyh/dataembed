/**
 * Faults in our database for tests: a trigger on one of our tables that runs some plpgsql when
 * one workspace's rows are inserted (an upsert's included), so it can refuse, sleep or wait.
 * Other suites share the tables, so it only fires for that workspace. Only for `*.test.ts` files
 * that run against a real Postgres.
 */
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import { getManagedPool } from "../datasource/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";

/** plpgsql that refuses with an error worth retrying (a serialization failure). */
export const REFUSE = "RAISE EXCEPTION 'refused for the test' USING ERRCODE = '40001';";
/** plpgsql that refuses with an error no retry fixes. */
export const REFUSE_FOR_GOOD = "RAISE EXCEPTION 'refused for good' USING ERRCODE = '22P05';";

/** How long a trigger's DDL waits for its table's lock before it steps aside and tries again. */
const DDL_LOCK_WAIT = "50ms";

/**
 * Creates or drops a trigger on a table every suite writes to (suites run in parallel), without
 * holding up their writes: a DDL waiting in the table's lock queue makes every later write of it
 * wait too, past bookkeeping's 250 ms lock timeout, so it waits at most `DDL_LOCK_WAIT` and tries
 * again once the writes ahead of it are done.
 */
export const alterSharedTable = async (statement: string): Promise<void> => {
  try {
    await getManagedPool().begin(async (tx) => {
      await tx.unsafe(`SET LOCAL lock_timeout = '${DDL_LOCK_WAIT}'`);
      await tx.unsafe(statement);
    });
  } catch (error) {
    if (!(error instanceof postgres.PostgresError && error.code === "55P03")) {
      throw error;
    }
    await sleep(20);
    await alterSharedTable(statement);
  }
};

/**
 * Runs `work` while our database runs `body` (plpgsql, which may read the row as `NEW`) before
 * (or, with `timing: "AFTER"`, after) each of the workspace's rows is inserted into `table`, or
 * only those `when` (SQL on `NEW`) holds for.
 */
export const withAppTrigger = async <T>(
  table: "attribute" | "object" | "record_event" | "record_value",
  organizationId: string,
  body: string,
  work: () => Promise<T>,
  { timing = "BEFORE", when }: { timing?: "AFTER" | "BEFORE"; when?: string } = {},
): Promise<T> => {
  const app = getManagedPool();
  const name = quoteIdent(`test_trigger_${randomBytes(4).toString("hex")}`);
  await app.unsafe(
    `CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} RETURN NEW; END $$`,
  );
  await alterSharedTable(
    `CREATE TRIGGER ${name} ${timing} INSERT ON public.${table} FOR EACH ROW
     WHEN (NEW.organization_id = '${organizationId}'${when ? ` AND (${when})` : ""})
     EXECUTE FUNCTION public.${name}()`,
  );
  try {
    return await work();
  } finally {
    await alterSharedTable(`DROP TRIGGER IF EXISTS ${name} ON public.${table}`);
    await app.unsafe(`DROP FUNCTION IF EXISTS public.${name}()`);
  }
};
