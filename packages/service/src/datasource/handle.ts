/**
 * An opened data source: what the record service reads it with, writes it with, and how the
 * recovery sweep learns how its writes ended. Every shipped kind is Postgres, so the writer is the
 * Postgres one (its intent hook and transaction ids are Postgres' `txid`s).
 */
import type { CommitChecks } from "./postgres/operation";
import type { PostgresWriter } from "./postgres/writer";
import type { SourceReader } from "./source";

export interface SourceHandle {
  commitChecks: CommitChecks;
  reader: SourceReader;
  writer: PostgresWriter;
}
