import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { relations } from "./drizzle-relations.ts";

const connectionString = process.env.POSTGRES_URL;

if (connectionString === undefined || connectionString === "") {
  throw new Error("POSTGRES_URL must be set");
}

const client = postgres(connectionString, {
  idle_timeout: 10,
  max: 10,
  prepare: false,
});

export const db = drizzle({ client, relations });

type Db = typeof db;

export type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A table sync writes many rows atomically through the same helpers the API uses. */
export type DbExecutor = Db | DbTransaction;
