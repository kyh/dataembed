import type { Db } from "@repo/db/drizzle-client";

export type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A table sync writes many rows atomically through the same helpers the API uses. */
export type DbExecutor = Db | DbTransaction;
