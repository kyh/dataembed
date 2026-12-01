import { call } from "@orpc/server";
import { runSavedQueryInput } from "@repo/contract/saved-query/saved-query-schema";
import type { SqlResult } from "@repo/contract/sql/sql-schema";
import { MAX_SQL_ROWS, sqlQueryInput } from "@repo/contract/sql/sql-schema";
import { truncate } from "@repo/contract/text";
import type { JsonObject } from "@repo/contract/value/value-schema";

import { appRouter } from "../../root-router.ts";
import { LIST_TEXT_LIMIT, MAX_READ_RESULT_CHARS } from "../compact.ts";
import type { Presenters } from "./presenter.ts";
import { agentLimit, presenter, toJson } from "./presenter.ts";

const AGENT_SQL_ROWS = 50;
const RESULT_FRAME_CHARS = 10_000;

const agentSqlLimit = agentLimit(AGENT_SQL_ROWS, MAX_SQL_ROWS).describe(
  `Rows to return at most (at most ${MAX_SQL_ROWS})`,
);

const agentSqlInput = sqlQueryInput.extend({ limit: agentSqlLimit });

const agentSavedRunInput = runSavedQueryInput.extend({ limit: agentSqlLimit });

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

const presentResult = (result: SqlResult) => {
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
};

export const sqlPresenters = {
  "savedQueries.run": presenter(agentSavedRunInput, async (input, { context }) =>
    presentResult(await call(appRouter.savedQueries.run, input, { context })),
  ),
  "sql.query": presenter(agentSqlInput, async (input, { context }) =>
    presentResult(await call(appRouter.sql.query, input, { context })),
  ),
} satisfies Presenters;
