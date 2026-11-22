import type { SqlResult, SqlStatementResult } from "@repo/contract/sql/sql-schema";

import type { SqlQuery } from "./sql";
import type {
  ScriptStatement,
  SqlExplainOptions,
  SqlRunOptions,
  SqlScriptOptions,
} from "./sql-console";
import type { PostgresWriter } from "./writer";
import type { SourceReader } from "./source";

export interface SourceHandle {
  applySchema: (statements: readonly SqlQuery[]) => Promise<void>;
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
