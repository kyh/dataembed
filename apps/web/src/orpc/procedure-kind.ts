/*
 * Whether a procedure only reads or may change something, as its declared access says (`kind`,
 * `@repo/contract/access`). A stale tab's refused call lost a change only when it was a write
 * (`createStaleTabGuard`): a refused read — a team change's follow-up re-read, the runs poll —
 * lost nothing, even while a mutation is still pending.
 */
import { accessAt } from "@repo/contract";

/** True unless the procedure at `path` (`["records", "list"]`) declares it only reads. */
export const isWriteProcedure = (path: readonly string[]): boolean =>
  accessAt(path)?.kind !== "read";
