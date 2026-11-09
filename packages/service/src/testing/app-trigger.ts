// Other suites share the tables, so a trigger fires only for one workspace's rows, or those a
// suite's condition picks out.
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { db } from "@repo/db/drizzle-client";
import postgres from "postgres";

import { quoteIdent } from "../datasource/sql";

export const REFUSE_FOR_GOOD = "RAISE EXCEPTION 'refused for good' USING ERRCODE = '22P05';";

const DDL_LOCK_WAIT = "50ms";

/** Either rolled the DDL back, so it can step aside and try again. */
const LOCK_FAILURES: ReadonlySet<string> = new Set(["40P01", "55P03"]);

/**
 * Suites run in parallel and a DDL waiting in a table's lock queue makes every later write wait
 * too, so it waits at most `DDL_LOCK_WAIT` and tries again once the writes ahead are done.
 */
export const alterSharedTable = async (statements: string): Promise<void> => {
  for (;;) {
    try {
      await db.$client.begin(async (tx) => {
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
 * `when` (SQL on `NEW`) keeps it to the suite's own rows; a condition that reads another table
 * (which `when` can't) goes in `body`. Most suites want `withAppTrigger`.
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
