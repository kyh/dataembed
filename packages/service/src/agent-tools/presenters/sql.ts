/**
 * The SQL tools' presenters: `sql_query`'s rows as arrays in column order, values cut to a
 * model's length and rows left out to fit the read limit, rather than refused by it.
 */
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { MAX_SQL_ROWS, sqlQueryInput } from "@repo/contract/sql/sql-schema";
import { truncate } from "@repo/contract/text";
import { call } from "@orpc/server";
import { z } from "zod";

import { appRouter } from "../../root-router";
import { LIST_TEXT_LIMIT, MAX_READ_RESULT_CHARS } from "../compact";
import type { Presenters } from "./presenter";
import { presenter, toJson } from "./presenter";

/** Rows an agent's query returns unless it asks for more. */
const AGENT_SQL_ROWS = 50;
/** Room the columns and the rest of the result keep under the read limit. */
const RESULT_FRAME_CHARS = 10_000;

const agentSqlInput = sqlQueryInput.extend({
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_SQL_ROWS)
    .default(AGENT_SQL_ROWS)
    .describe(`Rows to return at most (at most ${MAX_SQL_ROWS})`),
});

/** The rows that fit the read limit, each value cut to `LIST_TEXT_LIMIT`; whether any was cut. */
const fitRows = (rows: readonly (readonly (string | null)[])[]) => {
  const kept: (string | null)[][] = [];
  let length = 0;
  let cut = false;
  for (const row of rows) {
    const values = row.map((value) => (value === null ? null : truncate(value, LIST_TEXT_LIMIT)));
    cut ||= values.some((value, index) => value !== row[index]);
    length += JSON.stringify(values).length + 1;
    if (length > MAX_READ_RESULT_CHARS - RESULT_FRAME_CHARS) {
      return { cut: true, rows: kept };
    }
    kept.push(values);
  }
  return { cut, rows: kept };
};

export const sqlPresenters = {
  "sql.query": presenter(agentSqlInput, async (input, { context }): Promise<JsonValue> => {
    const result = await call(appRouter.sql.query, input, { context });
    const fitted = fitRows(result.rows);
    const presented: JsonObject = {
      columns: toJson(result.columns),
      durationMs: result.durationMs,
      rows: fitted.rows,
      truncated: result.truncated || fitted.cut,
    };
    if (fitted.cut) {
      presented.note = `Values were cut to ${LIST_TEXT_LIMIT} characters, or rows left out, to fit: select fewer columns or rows, or substr() a long value.`;
    }
    return presented;
  }),
} satisfies Presenters;
