import type { Db } from "@repo/db/drizzle-client";

/** A drizzle transaction on the app database. */
export type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Where metadata reads and writes run: the app database, or a transaction on it (bootstrap and
 * import write many rows atomically through the same helpers the API uses).
 */
export type DbExecutor = Db | DbTransaction;
