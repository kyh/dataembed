import type { BridgeStatement, StatementResult } from "@repo/contract/bridge/bridge-protocol";
import type { StatementClass } from "@repo/contract/sql/statement-kind";
import { commandClass, widestClass } from "@repo/contract/sql/statement-kind";
import pTimeout from "p-timeout";

import { connectionKindOf, lostCommitError, timeoutError } from "../postgres/errors";
import { DEADLINE_GRACE_MS } from "../postgres/limits";
import type {
  ScriptStatement,
  SqlExplainOptions,
  SqlRunOptions,
  SqlScriptOptions,
} from "../postgres/sql-console";
import {
  beyondReach,
  clampedCap,
  clampedTimeout,
  commitFailure,
  consoleOpening,
  explainPrefix,
  MAX_SQL_CELL_CHARS,
  MAX_SQL_RESULT_CHARS,
  parametersRefused,
  shiftedBack,
  statementFailure,
  stopped,
  stoppedError,
  textRows,
  toSqlFailure,
  TYPE_NAMES_SQL,
  typeNameParams,
} from "../postgres/sql-console";
import type { BridgeRoute } from "./bridge-session";
import type { BridgedBegin } from "./bridged-transaction";
import { openTransaction, rowsOf, StatementRefusalError } from "./bridged-transaction";

type Run = ReturnType<typeof openTransaction>["run"];

const serverOf = (cause: unknown) =>
  cause instanceof StatementRefusalError ? cause.server : cause;

const inBridgedTransaction = async <T>(
  where: { begin: BridgedBegin; route: BridgeRoute },
  readOnly: boolean,
  { signal, timeoutMs }: Pick<SqlRunOptions, "signal" | "timeoutMs">,
  work: (run: Run, opening: BridgeStatement) => Promise<T>,
  failure: (cause: unknown) => Error = (cause) => toSqlFailure(serverOf(cause)),
) => {
  if (stopped(signal)) {
    throw stoppedError();
  }

  const timeout = clampedTimeout(timeoutMs);
  const transaction = openTransaction(where.route, where.begin, readOnly);
  const { cancel } = transaction;
  signal?.addEventListener("abort", cancel, { once: true });

  try {
    return await pTimeout(work(transaction.run, { params: [], text: consoleOpening(timeout) }), {
      fallback: () => {
        throw timeoutError();
      },
      milliseconds: timeout + DEADLINE_GRACE_MS,
    });
  } catch (error) {
    throw stopped(signal) ? stoppedError() : failure(error);
  } finally {
    signal?.removeEventListener("abort", cancel);
    transaction.close();
  }
};

const collected = (result: StatementResult, rowCap: number, charCap?: number) => {
  const rows = textRows(rowCap, charCap);

  for (const cells of result.rows) {
    if (!rows.add(cells.map((cell) => (cell === null ? null : Buffer.from(cell))))) {
      break;
    }
  }

  return rows.result();
};

const columnsOf = async (run: Run, results: readonly StatementResult[]) => {
  const oids = results.flatMap((result) => result.columns.map((column) => column.type));

  if (oids.length === 0) {
    return () => [];
  }

  const [named] = await run([{ params: typeNameParams(oids), text: TYPE_NAMES_SQL }]);
  const names = new Map((named ? rowsOf(named) : []).map((row) => [Number(row.oid), row.name]));

  return (result: StatementResult) =>
    result.columns.map((column) => ({
      name: column.name,
      type: String(names.get(column.type) ?? "unknown"),
    }));
};

/** `runReadOnlySql` on the bridge's computer: the statement and its settings in one round trip. */
export const bridgedReadOnlySql = (
  where: { begin: BridgedBegin; route: BridgeRoute },
  text: string,
  options: SqlRunOptions,
) =>
  inBridgedTransaction(where, true, options, async (run, opening) => {
    const cap = clampedCap(options.rowCap);

    const [, result] = await run([
      opening,
      {
        cellChars: MAX_SQL_CELL_CHARS + 1,
        describe: true,
        params: [],
        rowCap: cap + 1,
        stopAtCap: true,
        text,
      },
    ]);

    if (result === undefined || result.parameters > 0) {
      throw parametersRefused();
    }

    const columns = await columnsOf(run, [result]);

    return { columns: columns(result), durationMs: result.durationMs, ...collected(result, cap) };
  });

const scriptStatement = (sql: string, rowCap: number) =>
  ({
    cellChars: MAX_SQL_CELL_CHARS + 1,
    describe: true,
    params: [],
    rowCap,
    text: sql,
  }) satisfies BridgeStatement;

const checkedReach = (results: readonly StatementResult[], reach: StatementClass) => {
  for (const [index, result] of results.entries()) {
    if (result.parameters > 0) {
      throw statementFailure(index)(parametersRefused());
    }

    if (widestClass([commandClass(result.command), reach]) !== reach) {
      throw beyondReach(result.command);
    }
  }
};

/**
 * `runSqlScript` on the bridge's computer: every statement in one batch, each command checked
 * against `reach` before the commit, which is the batch's only other round trip but its types'.
 */
export const bridgedSqlScript = (
  where: { begin: BridgedBegin; route: BridgeRoute },
  script: readonly ScriptStatement[],
  { reach, ...options }: SqlScriptOptions,
) =>
  inBridgedTransaction(where, false, options, async (run, opening) => {
    const rowCap = clampedCap(options.rowCap);
    const charCap = Math.floor(MAX_SQL_RESULT_CHARS / Math.max(1, script.length));
    let results: StatementResult[];

    try {
      [, ...results] = await run([
        opening,
        ...script.map((statement) => scriptStatement(statement.sql, rowCap + 1)),
      ]);
    } catch (error) {
      const at = error instanceof StatementRefusalError && error.at > 0 ? error.at - 1 : null;
      throw statementFailure(at)(serverOf(error));
    }

    checkedReach(results, reach);
    const columns = await columnsOf(run, results);

    if (stopped(options.signal)) {
      throw stoppedError();
    }

    try {
      await run([], "commit");
    } catch (error) {
      const kind = connectionKindOf(error);

      throw kind === null
        ? commitFailure(serverOf(error))
        : lostCommitError(kind, error instanceof Error ? error : undefined);
    }

    return results.map((result) => ({
      columns: columns(result),
      command: result.command,
      durationMs: result.durationMs,
      rowCount: result.count,
      ...collected(result, rowCap, charCap),
    }));
  });

/** `explainSql` on the bridge's computer. */
export const bridgedExplain = (
  where: { begin: BridgedBegin; route: BridgeRoute },
  text: string,
  { analyze, writes, ...options }: SqlExplainOptions,
) => {
  const prefix = explainPrefix(analyze);

  return inBridgedTransaction(
    where,
    !(analyze && writes),
    options,
    async (run, opening) => {
      const [, result] = await run([
        opening,
        { describe: true, params: [], text: `${prefix}${text}` },
      ]);

      if (result === undefined || result.parameters > 0) {
        throw parametersRefused();
      }

      return result.rows.at(0)?.at(0) ?? "[]";
    },
    (cause) => shiftedBack(toSqlFailure(serverOf(cause)), prefix.length),
  );
};
