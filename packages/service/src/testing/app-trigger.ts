/**
 * Faults in our database for tests: a trigger on `record_event` or `record_value` that runs some
 * plpgsql before each of one workspace's rows is inserted (an upsert's included), so it can
 * refuse, sleep or wait. Other suites share the tables, so it only fires for that workspace. Only
 * for `*.test.ts` files that run against a real Postgres.
 */
import { randomBytes } from "node:crypto";

import { getManagedPool } from "../datasource/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";

/** plpgsql that refuses with an error worth retrying (a serialization failure). */
export const REFUSE = "RAISE EXCEPTION 'refused for the test' USING ERRCODE = '40001';";
/** plpgsql that refuses with an error no retry fixes. */
export const REFUSE_FOR_GOOD = "RAISE EXCEPTION 'refused for good' USING ERRCODE = '22P05';";

/**
 * Runs `work` while our database runs `body` (plpgsql, which may read the row as `NEW`) before
 * each of the workspace's rows is inserted into `table`.
 */
export const withAppTrigger = async <T>(
  table: "record_event" | "record_value",
  organizationId: string,
  body: string,
  work: () => Promise<T>,
): Promise<T> => {
  const app = getManagedPool();
  const name = quoteIdent(`test_trigger_${randomBytes(4).toString("hex")}`);
  await app.unsafe(
    `CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} RETURN NEW; END $$`,
  );
  await app.unsafe(
    `CREATE TRIGGER ${name} BEFORE INSERT ON ${table} FOR EACH ROW
     WHEN (NEW.organization_id = '${organizationId}') EXECUTE FUNCTION public.${name}()`,
  );
  try {
    return await work();
  } finally {
    await app.unsafe(`DROP TRIGGER IF EXISTS ${name} ON ${table}`);
    await app.unsafe(`DROP FUNCTION IF EXISTS public.${name}()`);
  }
};
