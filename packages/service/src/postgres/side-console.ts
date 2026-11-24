import type { StatementResult } from "@repo/contract/bridge/bridge-protocol";
import postgres from "postgres";

import { connectionFailureOf } from "./connect";
import { lostCommitError } from "./errors";
import type { DataSourceSql } from "./pool-cache";
import type { ConsoleOpener, ConsoleStatement } from "./sql-console";
import { SQL_BATCH_ROWS } from "./sql-console";
import { StatementRefusalError } from "./statement-refusal";

const UTF8_MAX_BYTES = 4;

interface Cancellable {
  cancel: () => void;
}

const cancelQuietly = (query: Cancellable) => {
  void Promise.resolve(query.cancel()).catch(() => null);
};

const cellsOf = (row: readonly (Buffer | null)[], chars: number | undefined) => {
  let cut = false;

  const cells = row.map((value) => {
    if (value === null) {
      return null;
    }

    if (chars === undefined) {
      return value.toString("utf-8");
    }

    const text = value.toString("utf-8", 0, chars * UTF8_MAX_BYTES);
    cut ||= text.length > chars || value.length > chars * UTF8_MAX_BYTES;

    return text.slice(0, chars);
  });

  const width = cells.reduce((total, cell) => total + (cell?.length ?? 0), 0);

  return { cells, cut, width };
};

const unrun = (parameters: number) =>
  ({
    columns: [],
    command: "",
    count: null,
    durationMs: 0,
    parameters,
    rows: [],
    truncated: false,
  }) satisfies StatementResult;

/**
 * The console's transactions on a side connection of ours, its statements run one by one as a
 * bridge runs them. A read that stops at its cap stops at its `charCap` too, so rows past the
 * budget are never read. Its `BEGIN` goes with the first statement.
 */
export const sideConsole = (sql: DataSourceSql) => {
  const open: ConsoleOpener = (readOnly) => {
    let running: Cancellable | null = null;
    let cancelled = false;
    let begun = false;

    const track = <T extends Cancellable>(query: T) => {
      running = query;

      if (cancelled) {
        cancelQuietly(query);
      }

      return query;
    };

    const readToCap = async (statement: ConsoleStatement, cap: number) => {
      const rows: (string | null)[][] = [];
      let truncated = false;
      let size = 0;

      await track(sql.unsafe(statement.text, statement.params).raw()).cursor(
        Math.min(cap, SQL_BATCH_ROWS),
        (batch: readonly (readonly (Buffer | null)[])[]) => {
          for (const row of batch) {
            if (rows.length < cap && size <= (statement.charCap ?? Infinity)) {
              const { cells, cut, width } = cellsOf(row, statement.cellChars);
              truncated ||= cut;
              size += width;
              rows.push(cells);
            }
          }

          return rows.length >= cap || size > (statement.charCap ?? Infinity)
            ? sql.CLOSE
            : undefined;
        },
      );

      return {
        rows,
        truncated: truncated || rows.length >= cap || size > (statement.charCap ?? Infinity),
      };
    };

    const execute = async (statement: ConsoleStatement) => {
      const started = performance.now();

      const described =
        statement.describe === true
          ? await track(sql.unsafe(statement.text, statement.params)).describe()
          : null;

      const parameters = described?.types.length ?? statement.params.length;

      if (described !== null && parameters !== statement.params.length) {
        return { result: unrun(parameters), stop: true };
      }

      if (statement.stopAtCap === true && statement.rowCap !== undefined && described !== null) {
        const read = await readToCap(statement, statement.rowCap);

        return {
          result: {
            columns: described.columns.map(({ name, type }) => ({ name, type })),
            command: "",
            count: null,
            durationMs: Math.round(performance.now() - started),
            parameters,
            ...read,
          } satisfies StatementResult,
          stop: false,
        };
      }

      const answer = await track(sql.unsafe(statement.text, statement.params).raw());
      const kept = statement.rowCap === undefined ? answer : answer.slice(0, statement.rowCap);
      const rows = kept.map((row) => cellsOf(row, statement.cellChars));

      return {
        result: {
          columns: (described?.columns ?? answer.columns).map(({ name, type }) => ({
            name,
            type,
          })),
          command: answer.command,
          count: Number.isInteger(answer.count) ? answer.count : null,
          durationMs: Math.round(performance.now() - started),
          parameters,
          rows: rows.map(({ cells }) => cells),
          truncated: kept.length < answer.length || rows.some(({ cut }) => cut),
        } satisfies StatementResult,
        stop: false,
      };
    };

    const run = async (statements: readonly ConsoleStatement[]) => {
      if (!begun) {
        begun = true;
        // WARNING: not `sql.begin` (commits work that returns) nor `sql.reserve` (never resolves without `fetch_types`).
        await track(sql.unsafe(readOnly ? "BEGIN READ ONLY" : "BEGIN READ WRITE"));
      }

      const results: StatementResult[] = [];

      for (const statement of statements) {
        try {
          const { result, stop } = await execute(statement);
          results.push(result);

          if (stop) {
            break;
          }
        } catch (error) {
          throw error instanceof postgres.PostgresError
            ? new StatementRefusalError(error, results)
            : error;
        }
      }

      return results;
    };

    const commit = async () => {
      try {
        await track(sql.unsafe("COMMIT"));
      } catch (error) {
        const lost = error instanceof Error ? connectionFailureOf(error) : null;

        throw lost === null
          ? error
          : lostCommitError(lost, error instanceof Error ? error : undefined);
      }
    };

    return {
      abandon: () => {
        void sql.end({ timeout: 0 });
      },
      cancel: () => {
        cancelled = true;

        if (running) {
          cancelQuietly(running);
        }
      },
      close: async () => {
        if (begun) {
          await sql.unsafe("ROLLBACK").catch(() => null);
        }
      },
      commit,
      run,
    };
  };

  return open;
};
