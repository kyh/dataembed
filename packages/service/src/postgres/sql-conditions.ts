import postgres from "postgres";

import { tableOf } from "./binding";
import { sqlConditionText } from "./compile-filter";
import { causesOf } from "./driver-error";
import { validationError } from "./errors";
import type { CountQuery, SourceFilter, SqlCondition } from "./source";
import type { Transaction } from "./transaction";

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

  for (const condition of conditions) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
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
  }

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
