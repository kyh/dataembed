import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { db } from "@repo/db/drizzle-client";
import { getTableName } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import postgres from "postgres";

import { quoteIdent } from "../postgres/sql";

export const REFUSE_FOR_GOOD = "RAISE EXCEPTION 'refused for good' USING ERRCODE = '22P05';";

const DDL_LOCK_WAIT = "50ms";

const LOCK_FAILURES: ReadonlySet<string> = new Set(["40P01", "55P03"]);

/**
 * Suites run in parallel and a DDL waiting in a table's lock queue makes every later write wait
 * too, so it waits at most `DDL_LOCK_WAIT` and tries again once the writes ahead are done.
 */
export const alterSharedTable = async (statements: string) => {
  for (;;) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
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

    // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
    await sleep(20);
  }
};

type TriggerTiming = "AFTER" | "BEFORE";

type TriggerEvent = "INSERT" | "UPDATE";

/** `column` of the row a trigger fires for, as its `when` or `body` reads it. */
export const newValueOf = (column: AnyPgColumn) => `NEW.${quoteIdent(column.name)}`;

/**
 * `when` (SQL on `NEW`) keeps it to the suite's own rows; a condition that reads another table
 * (which `when` can't) goes in `body`. Most suites want `withAppTrigger`.
 */
export const withTrigger = async <T>(
  table: PgTable,
  {
    body,
    on = "INSERT",
    timing = "BEFORE",
    when,
  }: { body: string; on?: TriggerEvent; timing?: TriggerTiming; when?: string },
  work: () => Promise<T>,
) => {
  const name = quoteIdent(`test_trigger_${randomBytes(4).toString("hex")}`);
  const target = `public.${quoteIdent(getTableName(table))}`;

  try {
    await alterSharedTable(
      `CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} RETURN NEW; END $$;
       CREATE TRIGGER ${name} ${timing} ${on} ON ${target} FOR EACH ROW
       ${when ? `WHEN (${when})` : ""} EXECUTE FUNCTION public.${name}()`,
    );

    return await work();
  } finally {
    await alterSharedTable(
      `DROP TRIGGER IF EXISTS ${name} ON ${target}; DROP FUNCTION IF EXISTS public.${name}()`,
    );
  }
};

export const withAppTrigger = <T>(
  table: PgTable & { workspaceId: AnyPgColumn },
  workspaceId: string,
  body: string,
  work: () => Promise<T>,
  { on, timing, when }: { on?: TriggerEvent; timing?: TriggerTiming; when?: string } = {},
) =>
  withTrigger(
    table,
    {
      body,
      on,
      timing,
      when: `${newValueOf(table.workspaceId)} = '${workspaceId}'${when ? ` AND (${when})` : ""}`,
    },
    work,
  );
