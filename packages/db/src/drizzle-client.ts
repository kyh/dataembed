import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { relations } from "./drizzle-relations";
import { TRANSACTION_SETTINGS } from "./session-limits";

const connectionString = process.env.POSTGRES_URL;
if (!connectionString) {
  throw new Error("POSTGRES_URL must be set");
}

// `max_pipeline` stays at postgres.js's default: lowering it (to bound how many queries wait
// behind a connection whose path went dead) stops postgres.js from reserving a connection for a
// transaction whose BEGIN queued behind a busy one, which leaves sessions idle in transaction and
// loses writes that already reported success.
const client = postgres(connectionString, {
  // Reconnects after a lost connection wait 0.1, 0.2, 0.4 … s, at most 1 s (postgres.js's own
  // backoff grows to 20 s after a few failures): writes retry their bookkeeping for 15 s
  // (`crm/bookkeeping.ts`), so a database back after a brief outage is reached within that.
  backoff: (retries: number) => Math.min(0.1 * 2 ** retries, 1),
  max: 10,
  // Supabase's transaction pooler doesn't support prepared statements.
  prepare: false,
});

// `relations` (not `schema`) is what powers `db.query.*` and what better-auth's
// drizzle adapter resolves its models through; the graph carries every table.
const drizzled = drizzle({ client, relations });
const begin = drizzled.transaction.bind(drizzled);
const ARM = sql.raw(TRANSACTION_SETTINGS);

/**
 * Every transaction of ours (better-auth's included) opens with `TRANSACTION_SETTINGS`, a
 * statement without parameters, so its idle timeout and keepalives hold before any statement
 * postgres.js sends in two halves: an orphan (its client gone) never holds its locks for long.
 */
const transaction: typeof drizzled.transaction = (work, config) =>
  begin(async (tx) => {
    await tx.execute(ARM);
    return await work(tx);
  }, config);

export const db = Object.assign(drizzled, { transaction });

export type Db = typeof db;
