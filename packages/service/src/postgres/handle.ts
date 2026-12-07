import type { CopyJob } from "@repo/contract/bridge/bridge-protocol";
import type { SqlResult, SqlStatementResult } from "@repo/contract/sql/sql-schema";

import type { BridgeRoute } from "../bridge/bridge-session.ts";
import type { BridgedBegin } from "../bridge/bridged-transaction.ts";
import type { DataSourceSql } from "./pool-cache.ts";
import type { SourceReader } from "./source.ts";
import type {
  ScriptStatement,
  SqlExplainOptions,
  SqlRunOptions,
  SqlScriptOptions,
} from "./sql-console.ts";
import type { SqlQuery } from "./sql.ts";
import type { Transaction } from "./transaction.ts";
import type { PostgresWriter } from "./writer.ts";

interface SourceOperations {
  applySchema: (statements: readonly SqlQuery[]) => Promise<void>;
  /** A READ ONLY transaction of the caller's own statements. */
  read: <T>(work: (tx: Transaction) => Promise<T>) => Promise<T>;
  reader: SourceReader;
  sql: (text: string, options: SqlRunOptions) => Promise<SqlResult>;
  /** The console's writes: the statements in one transaction, all or nothing. */
  sqlScript: (
    script: readonly ScriptStatement[],
    options: SqlScriptOptions,
  ) => Promise<SqlStatementResult[]>;
  /** Postgres's JSON plan of one statement, as text. */
  sqlPlan: (text: string, options: SqlExplainOptions) => Promise<string>;
  writer: PostgresWriter;
}

/**
 * A source's database, as the server reaches it: directly (a cloud source), or through the bridge
 * on the computer that serves it (a local source), which runs every statement there.
 */
export type SourceHandle = SourceOperations &
  (
    | {
        kind: "direct";
        /** A connection of its own for one long piece of work (a table copy), closed after it. */
        session: <T>(work: (sql: DataSourceSql) => Promise<T>) => Promise<T>;
      }
    | {
        begin: BridgedBegin;
        kind: "bridged";
        /**
         * Hands a table copy to the bridge's computer, which runs it on its own and reports back.
         * Throws only when the bridge surely won't run it: a job that went out unanswered may run.
         */
        runCopy: (job: CopyJob) => Promise<void>;
        route: BridgeRoute;
      }
  );
