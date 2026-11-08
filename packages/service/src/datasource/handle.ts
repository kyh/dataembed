/**
 * An opened data source: what the record service reads it with and writes it with.
 */
import type { PostgresWriter } from "./postgres/writer";
import type { SourceReader } from "./source";

export interface SourceHandle {
  reader: SourceReader;
  writer: PostgresWriter;
}
