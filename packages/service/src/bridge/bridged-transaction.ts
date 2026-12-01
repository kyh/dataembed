import type {
  BridgedLogin,
  BridgeMessage,
  BridgeStatement,
  ServerMessage,
  StatementResult,
} from "@repo/contract/bridge/bridge-protocol";
import type postgres from "postgres";

import { connectionKindOf, lostCommitError, queryError } from "../postgres/errors.ts";
import type { ConsoleOpener, ConsoleStatement } from "../postgres/sql-console.ts";
import type { SqlQuery } from "../postgres/sql.ts";
import { StatementRefusalError } from "../postgres/statement-refusal.ts";
import type { SentStatement, TransactionDriver } from "../postgres/transaction.ts";
import type { BridgeRoute, BridgeSession } from "./bridge-session.ts";
import { openBridgeSession, serverErrorOf } from "./bridge-session.ts";

/** What a local source's transactions open with on its bridge: its login, and whether it may write. */
export interface BridgedBegin {
  login: BridgedLogin;
  readOnlySource: boolean;
}

const ignore = () => null;

const rowsOf = (result: StatementResult) =>
  result.rows.map((cells) => {
    const row: postgres.Row = {};

    for (const [index, column] of result.columns.entries()) {
      row[column.name] = cells[index] ?? null;
    }

    return row;
  });

const resultsOf = (reply: BridgeMessage) => {
  if (reply.type === "failed") {
    throw new StatementRefusalError(serverErrorOf(reply.error), reply.results);
  }

  if (reply.type !== "results") {
    throw queryError("The bridge answered what this server didn't ask.");
  }

  return reply.results;
};

const openTransaction = (route: BridgeRoute, begin: BridgedBegin, readOnly: boolean) => {
  let session: Promise<BridgeSession> | null = null;
  let begun = false;

  const run = async (statements: readonly BridgeStatement[], end: "commit" | null = null) => {
    session ??= openBridgeSession(route);
    const opened = await session;

    const messages: ServerMessage[] = begun
      ? []
      : [
          {
            login: begin.login,
            mode: readOnly ? "read_only" : "read_write",
            readOnlySource: begin.readOnlySource,
            type: "begin",
          },
        ];

    begun = true;
    messages.push({ end, statements: [...statements], type: "run" });

    return resultsOf(await opened.request(messages));
  };

  const cancel = () => {
    void session
      ?.then(async (opened) => {
        await opened.tell({ type: "cancel" });

        return null;
      })
      .catch(ignore);
  };

  const commit = async () => {
    try {
      await run([], "commit");
    } catch (error) {
      const kind = connectionKindOf(error);

      if (kind !== null) {
        throw lostCommitError(kind, error instanceof Error ? error : undefined);
      }

      throw error instanceof StatementRefusalError ? error.server : error;
    }
  };

  const close = () => {
    void session
      ?.then(async (opened) => {
        await opened.close();

        return null;
      })
      .catch(ignore);
  };

  return { cancel, close, commit, run, started: () => session !== null };
};

interface Queued {
  query: SqlQuery;
  reply: PromiseWithResolvers<StatementResult>;
}

const settle = (batch: readonly Queued[], results: readonly StatementResult[], error: Error) => {
  for (const [index, { reply }] of batch.entries()) {
    const result = results[index];

    if (result === undefined) {
      reply.reject(error);
    } else {
      reply.resolve(result);
    }
  }
};

/** `runTransaction`'s driver for a local source: its statements run on the bridge's computer. */
export const bridgedDriver = (route: BridgeRoute, begin: BridgedBegin) =>
  ({
    begin: async (readOnly, work) => {
      const transaction = openTransaction(route, begin, readOnly);
      let queued: Queued[] = [];

      const flush = async () => {
        const batch = queued;
        queued = [];

        try {
          const results = await transaction.run(
            batch.map(({ query }) => ({ params: query.params, text: query.text })),
          );

          settle(batch, results, queryError());
        } catch (error) {
          const failure = error instanceof Error ? error : queryError();

          settle(
            batch,
            failure instanceof StatementRefusalError ? failure.results : [],
            failure instanceof StatementRefusalError ? failure.server : failure,
          );
        }
      };

      const send = (query: SqlQuery) => {
        const reply = Promise.withResolvers<StatementResult>();

        if (queued.length === 0) {
          setImmediate(() => {
            void flush();
          });
        }

        queued.push({ query, reply });

        return {
          cancel: transaction.cancel,
          result: reply.promise.then((result) => ({
            count: result.count ?? result.rows.length,
            rows: rowsOf(result),
          })),
        } satisfies SentStatement;
      };

      try {
        await work({ send });
      } catch (error) {
        transaction.close();
        throw error;
      }

      if (transaction.started() && !readOnly) {
        try {
          await transaction.commit();
        } finally {
          transaction.close();
        }

        return;
      }

      transaction.close();
    },
  }) satisfies TransactionDriver;

const onTheWire = ({ cellChars, describe, params, rowCap, stopAtCap, text }: ConsoleStatement) =>
  ({ cellChars, describe, params, rowCap, stopAtCap, text }) satisfies BridgeStatement;

/** The console's transactions on a bridge's computer: a read that stops at its cap ignores `charCap`. */
export const bridgedConsole = (route: BridgeRoute, begin: BridgedBegin) => {
  const open: ConsoleOpener = (readOnly) => {
    const transaction = openTransaction(route, begin, readOnly);

    return {
      abandon: transaction.close,
      cancel: transaction.cancel,
      close: transaction.close,
      commit: transaction.commit,
      run: async (statements) => await transaction.run(statements.map(onTheWire)),
    };
  };

  return open;
};
