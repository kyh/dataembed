import { runInOrder } from "@repo/contract/run-in-order";
import postgres from "postgres";

import { tableOf } from "./binding.ts";
import { sqlConditionText } from "./compile-filter.ts";
import { causesOf } from "./driver-error.ts";
import { validationError } from "./errors.ts";
import type { CountQuery, SourceFilter, SqlCondition } from "./source.ts";
import type { Transaction } from "./transaction.ts";

const sqlConditionsIn: (filter: SourceFilter | null) => SqlCondition[] = (filter) =>
  (filter?.conditions ?? []).flatMap((entry) => {
    if ("sql" in entry) {
      return [entry];
    }

    return "conditions" in entry ? sqlConditionsIn(entry) : [];
  });

const RUNTIME_FAILURE_CLASSES = ["22", "25", "2F", "38", "39"];

const conditionRefusal = (error: postgres.PostgresError) =>
  validationError(`The SQL condition doesn't run: ${error.message}.`, null, error);

/**
 * Runs `work`, a read of `query`'s rows, after Postgres has parsed and planned each SQL condition
 * on its own (`LIMIT 0` reads nothing), so a mistake in one is refused in its own words, never as
 * the table having changed. What it refuses only as it runs (a value, a write in this READ ONLY
 * transaction) is worded the same.
 */
export const withSqlConditions = async <T>(
  tx: Transaction,
  query: Pick<CountQuery, "filter" | "object">,
  work: () => Promise<T>,
) => {
  const conditions = sqlConditionsIn(query.filter);

  await runInOrder(conditions, async (condition) => {
    try {
      await tx.query({
        params: [],
        text: `SELECT 1 FROM ${tableOf(query.object)} WHERE ${sqlConditionText(condition)} LIMIT 0`,
      });
    } catch (error) {
      const server = causesOf(error).find((cause) => cause instanceof postgres.PostgresError);

      if (server === undefined || server.code.startsWith("57") || server.code.startsWith("08")) {
        throw error;
      }

      throw conditionRefusal(server);
    }
  });

  try {
    return await work();
  } catch (error) {
    const server =
      conditions.length > 0
        ? causesOf(error).find((cause) => cause instanceof postgres.PostgresError)
        : undefined;

    if (
      server !== undefined &&
      RUNTIME_FAILURE_CLASSES.some((code) => server.code.startsWith(code))
    ) {
      throw conditionRefusal(server);
    }

    throw error;
  }
};
