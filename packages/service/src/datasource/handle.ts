/**
 * An opened data source: what the record service reads it with and writes it with, and the
 * read-only SQL people and agents write against it.
 */
import type { SqlResult } from "@repo/contract/sql/sql-schema";

import type { SqlRunOptions } from "./postgres/sql-console";
import type { PostgresWriter } from "./postgres/writer";
import type { SourceReader } from "./source";

export interface SourceHandle {
  reader: SourceReader;
  /**
   * Runs one read-only statement a person or an agent wrote (`postgres/sql-console.ts`), on a
   * connection of its own. A `SqlError` says what is wrong with it.
   */
  sql: (text: string, options: SqlRunOptions) => Promise<SqlResult>;
  writer: PostgresWriter;
}
