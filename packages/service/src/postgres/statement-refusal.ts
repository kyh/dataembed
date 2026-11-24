import type { StatementResult } from "@repo/contract/bridge/bridge-protocol";

/** A statement of a batch the database refused: the server's error, and the results before it. */
export class StatementRefusalError extends Error {
  readonly results: readonly StatementResult[];
  readonly server: Error;

  constructor(server: Error, results: readonly StatementResult[]) {
    super(server.message, { cause: server });
    this.name = "StatementRefusalError";
    this.results = results;
    this.server = server;
  }

  /** How many statements of its batch ran before it. */
  get at() {
    return this.results.length;
  }
}
