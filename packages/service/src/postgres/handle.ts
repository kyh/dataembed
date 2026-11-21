import type { SqlResult } from "@repo/contract/sql/sql-schema";

import type { SqlQuery } from "./sql";
import type { SqlRunOptions } from "./sql-console";
import type { PostgresWriter } from "./writer";
import type { SourceReader } from "./source";

export interface SourceHandle {
  applySchema: (statements: readonly SqlQuery[]) => Promise<void>;
  reader: SourceReader;
  sql: (text: string, options: SqlRunOptions) => Promise<SqlResult>;
  writer: PostgresWriter;
}
