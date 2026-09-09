import { eq } from "drizzle-orm";

import type { Db } from "@repo/db/drizzle-client";
import { searchSessions } from "@repo/db/drizzle-schema";

export type WebsetRow = typeof searchSessions.$inferSelect;

/**
 * Load a webset row and assert it is bound to the calling eve session.
 * get_webset performs the binding; every other tool goes through this,
 * which enforces both call order and webset isolation.
 */
export const requireBoundWebset = async (
  db: Db,
  websetId: string,
  eveSessionId: string,
): Promise<WebsetRow> => {
  const row = await db.query.searchSessions.findFirst({
    where: eq(searchSessions.id, websetId),
  });

  if (!row) {
    throw new Error(`Webset ${websetId} does not exist. Check the id in your task message.`);
  }

  if (row.eveSessionId !== eveSessionId) {
    throw new Error("This webset is not bound to your session yet. Call get_webset first.");
  }

  return row;
};

/** Heartbeat so the app's run-lease sees the run as alive. */
export const touchWebset = async (db: Db, websetId: string): Promise<void> => {
  await db
    .update(searchSessions)
    .set({ lastRunAt: new Date() })
    .where(eq(searchSessions.id, websetId));
};

/**
 * Cooperative cancellation check for long-running tools. eve exposes no
 * session-abort endpoint, so the money-spending tools (search fan-out,
 * verification) poll this between work units and bail early. Returns true when
 * the run should stop: the webset was deleted, cancelled (Stop clears
 * eveSessionId), superseded by a resumed run (eveSessionId changed), or already
 * finalized (status no longer processing).
 */
export const isRunCancelled = async (
  db: Db,
  websetId: string,
  eveSessionId: string,
): Promise<boolean> => {
  const row = await db.query.searchSessions.findFirst({
    columns: { eveSessionId: true, status: true },
    where: eq(searchSessions.id, websetId),
  });
  if (!row) {
    return true;
  }
  if (row.eveSessionId !== eveSessionId) {
    return true;
  }
  return row.status !== "processing";
};
