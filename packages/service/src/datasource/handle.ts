/**
 * An opened data source: what the record service reads it with and writes it with, the
 * read-only SQL people and agents write against it, and the schema changes dataembed makes.
 */
import type { SqlResult } from "@repo/contract/sql/sql-schema";

import type { SqlQuery } from "./sql";
import type { SqlRunOptions } from "./sql-console";
import type { PostgresWriter } from "./writer";
import type { SourceReader } from "./source";

export interface SourceHandle {
  /**
   * Runs schema changes (`ddl.ts`) in one transaction; refused unless the source's
   * access allows them (`schema_write`).
   */
  applySchema: (statements: readonly SqlQuery[]) => Promise<void>;
  reader: SourceReader;
  /**
   * Runs one read-only statement a person or an agent wrote (`sql-console.ts`), on a
   * connection of its own. A `SqlError` says what is wrong with it.
   */
  sql: (text: string, options: SqlRunOptions) => Promise<SqlResult>;
  writer: PostgresWriter;
}
