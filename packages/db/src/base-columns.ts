import { sql } from "drizzle-orm";
import { timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Every entity row's own columns: a v4 uuid the database mints, so raw SQL inserts get one too,
 * and when the row was made and last changed. An append-only table takes `id` and `createdAt`
 * alone; a composite-key or 1:1 extension table has no `id`. Only drizzle's `update()` moves
 * `updatedAt`: a raw SQL update sets it itself.
 */
export const baseColumns = {
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  id: uuid().defaultRandom().primaryKey(),
  updatedAt: timestamp({ withTimezone: true })
    .defaultNow()
    .$onUpdate(() => sql`now()`)
    .notNull(),
};
