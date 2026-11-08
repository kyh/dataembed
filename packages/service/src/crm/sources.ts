/**
 * Stored data sources, opened: the record service's one way to a source's records
 * (`openSource`), which reads the source's tables again soon after a statement finds one of them
 * changed. Sealing new credentials, testing details before they're saved, and letting go of what
 * a source opened.
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { TestConnectionInput } from "@repo/contract/data-source/data-source-schema";
import { ORPCError } from "@orpc/server";

import { scheduleBackground } from "../background";
import { sealSecret } from "../crypto/secret-box";
import type { SourceHandle } from "../datasource/handle";
import { testConnectionDetails } from "../datasource/postgres/open";
import { evictExternalPool } from "../datasource/postgres/pool-cache";
import type { DataSourceRow } from "./dto";
import { cacheKeyOf, dataSourceSecretAad, openSourceHandle } from "./source-handles";
import { MISMATCH_RESYNC_MS, syncInBackground } from "./table-sync";

/**
 * Opens a stored source for record work; cheap per call (see `openSourceHandle`). A statement
 * that names a table or column the database no longer has syncs the source after the response,
 * unless it was read in the last `MISMATCH_RESYNC_MS`: so its objects catch up without anyone
 * syncing, and a page that keeps asking for a dropped table doesn't read the tables each time.
 */
export const openSource = (row: DataSourceRow): SourceHandle =>
  openSourceHandle(row, () => {
    syncInBackground(row, new Date(Date.now() - MISMATCH_RESYNC_MS));
  });

/**
 * Seals a source's credentials for `data_source.secrets`, bound to its row; null when there are
 * none to keep (every value blank). PRECONDITION_FAILED when the server has no encryption key.
 */
export const sealSecrets = (credentials: JsonObject, organizationId: string, id: string) => {
  const kept = Object.entries(credentials).filter(([, value]) => value !== "" && value !== null);
  if (kept.length === 0) {
    return null;
  }
  try {
    return sealSecret(
      JSON.stringify(Object.fromEntries(kept)),
      dataSourceSecretAad(organizationId, id),
    );
  } catch (error) {
    throw new ORPCError("PRECONDITION_FAILED", {
      cause: error,
      message:
        "This server has no encryption key (DATA_ENCRYPTION_KEY or BETTER_AUTH_SECRET), so it can't store passwords.",
    });
  }
};

/**
 * Tests connection details before they're saved, on a one-off pool, with the access and schemas
 * they would have; nothing is stored. The procedures that reach here count it against the
 * person's connection limit (`RATE_LIMITS.connection`).
 */
export const testConnection = (input: TestConnectionInput) => testConnectionDetails(input);

/**
 * Forgets what a source's current settings opened (a pool), without reading its credentials:
 * call it after they changed, or the source was deleted. The old pool drains after the response
 * (its transactions run to their own end), so the caller never waits for a slow statement of it.
 */
export const evictSource = (row: DataSourceRow) => {
  const draining = evictExternalPool(cacheKeyOf(row));
  scheduleBackground(() => draining, `release the connection of data source ${row.id}`);
};
