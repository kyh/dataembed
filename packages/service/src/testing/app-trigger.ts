/**
 * Faults in our database for tests: a trigger on one of our tables that runs some plpgsql when
 * one workspace's rows are inserted (an upsert's included) or updated, or the rows a condition of
 * the suite's picks out, so it can refuse, sleep or wait. Other suites share the tables, so it only
 * fires for those. Only for `*.test.ts` files that run against a real Postgres.
 */
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import { getManagedPool } from "../datasource/postgres/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";

/** plpgsql that refuses with an error worth retrying (a serialization failure). */
export const REFUSE = "RAISE EXCEPTION 'refused for the test' USING ERRCODE = '40001';";
/** plpgsql that refuses with an error no retry fixes. */
export const REFUSE_FOR_GOOD = "RAISE EXCEPTION 'refused for good' USING ERRCODE = '22P05';";

/** How long a trigger's DDL waits for its table's lock before it steps aside and tries again. */
const DDL_LOCK_WAIT = "50ms";

/**
 * Lock failures a DDL steps aside from and tries again: its lock wait ran out (55P03), or it was
 * picked to break a deadlock (40P01) with another suite's DDL or writes. Either rolled it back.
 */
const LOCK_FAILURES: ReadonlySet<string> = new Set(["40P01", "55P03"]);

/**
 * Creates or drops a trigger on a table every suite writes to (suites run in parallel), without
 * holding up their writes: a DDL waiting in the table's lock queue makes every later write of it
 * wait too, so it waits at most `DDL_LOCK_WAIT` and tries
 * again once the writes ahead of it are done (or after losing a deadlock). `statements` run in one
 * transaction, so a failure leaves none of them done.
 */
export const alterSharedTable = async (statements: string): Promise<void> => {
  for (;;) {
    try {
      await getManagedPool().begin(async (tx) => {
        await tx.unsafe(`SET LOCAL lock_timeout = '${DDL_LOCK_WAIT}'`);
        await tx.unsafe(statements);
      });
      return;
    } catch (error) {
      if (!(error instanceof postgres.PostgresError && LOCK_FAILURES.has(error.code))) {
        throw error;
      }
    }
    await sleep(20);
  }
};

type TriggerTiming = "AFTER" | "BEFORE";
type TriggerEvent = "INSERT" | "UPDATE";

/**
 * Runs `work` while our database runs `body` (plpgsql, which may read the row as `NEW`) before
 * (or, with `timing: "AFTER"`, after) each row inserted into `table` (or, with `on: "UPDATE"`,
 * updated in it) that `when` (SQL on `NEW`) holds for, or each row without one. `when` keeps it to the suite's own rows; a condition that
 * reads another table (which `when` can't) goes in `body`. Most suites want `withAppTrigger`.
 */
export const withTrigger = async <T>(
  table: "activity" | "attribute" | "object" | "organization" | "view",
  {
    body,
    on = "INSERT",
    timing = "BEFORE",
    when,
  }: { body: string; on?: TriggerEvent; timing?: TriggerTiming; when?: string },
  work: () => Promise<T>,
): Promise<T> => {
  const name = quoteIdent(`test_trigger_${randomBytes(4).toString("hex")}`);
  try {
    // The function and its trigger come in one transaction, so a setup that fails leaves neither.
    await alterSharedTable(
      `CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} RETURN NEW; END $$;
       CREATE TRIGGER ${name} ${timing} ${on} ON public.${table} FOR EACH ROW
       ${when ? `WHEN (${when})` : ""} EXECUTE FUNCTION public.${name}()`,
    );
    return await work();
  } finally {
    // Whatever failed above, the trigger never outlives the call: it could hold up (or refuse)
    // every later write it matches.
    await alterSharedTable(
      `DROP TRIGGER IF EXISTS ${name} ON public.${table}; DROP FUNCTION IF EXISTS public.${name}()`,
    );
  }
};

/**
 * `withTrigger` on the workspace's rows of `table`, or only those `when` (SQL on `NEW`) holds
 * for.
 */
export const withAppTrigger = <T>(
  table: "activity" | "attribute" | "object",
  organizationId: string,
  body: string,
  work: () => Promise<T>,
  { on, timing, when }: { on?: TriggerEvent; timing?: TriggerTiming; when?: string } = {},
): Promise<T> =>
  withTrigger(
    table,
    {
      body,
      on,
      timing,
      when: `NEW.organization_id = '${organizationId}'${when ? ` AND (${when})` : ""}`,
    },
    work,
  );
