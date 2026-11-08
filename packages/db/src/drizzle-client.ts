import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { relations } from "./drizzle-relations";

const connectionString = process.env.POSTGRES_URL;
if (!connectionString) {
  throw new Error("POSTGRES_URL must be set");
}

// `max_pipeline` stays at postgres.js's default: lowering it (to bound how many queries wait
// behind a connection whose path went dead) stops postgres.js from reserving a connection for a
// transaction whose BEGIN queued behind a busy one, which leaves sessions idle in transaction and
// loses writes that already reported success.
const client = postgres(connectionString, {
  max: 10,
  // Supabase's transaction pooler doesn't support prepared statements.
  prepare: false,
});

// `relations` (not `schema`) is what powers `db.query.*` and what better-auth's
// drizzle adapter resolves its models through; the graph carries every table.
export const db = drizzle({ client, relations });

export type Db = typeof db;
