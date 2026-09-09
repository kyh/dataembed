import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./drizzle-schema";
import * as schemaAuth from "./drizzle-schema-auth";

const connectionString = process.env.POSTGRES_URL;
if (!connectionString) {
  throw new Error("POSTGRES_URL must be set");
}

const client = postgres(connectionString, {
  max: 10,
  // Supabase's transaction pooler doesn't support prepared statements.
  prepare: false,
});

export const db = drizzle({
  casing: "snake_case",
  client,
  schema: { ...schemaAuth, ...schema },
});

export type Db = typeof db;
