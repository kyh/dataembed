/**
 * An opened data source: what the record service reads it with and writes it with. Every shipped
 * kind is Postgres, so the writer is the Postgres one.
 */
import type { PostgresWriter } from "./postgres/writer";
import type { SourceReader } from "./source";

export interface SourceHandle {
  reader: SourceReader;
  writer: PostgresWriter;
}
