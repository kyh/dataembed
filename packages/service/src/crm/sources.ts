import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { TestConnectionInput } from "@repo/contract/data-source/data-source-schema";
import { ORPCError } from "@orpc/server";

import { scheduleBackground } from "../background";
import { sealSecret } from "../crypto/secret-box";
import type { SourceHandle } from "../datasource/handle";
import { testConnectionDetails } from "../datasource/open";
import { evictExternalPool } from "../datasource/pool-cache";
import type { DataSourceRow } from "./dto";
import { cacheKeyOf, dataSourceSecretAad, openSourceHandle } from "./source-handles";
import { MISMATCH_RESYNC_MS, syncInBackground } from "./table-sync";

// A statement naming a vanished table or column resyncs the source after the response, unless it
// was read in the last `MISMATCH_RESYNC_MS`.
export const openSource = (row: DataSourceRow): SourceHandle =>
  openSourceHandle(row, () => {
    syncInBackground(row, new Date(Date.now() - MISMATCH_RESYNC_MS));
  });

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

export const testConnection = (input: TestConnectionInput) => testConnectionDetails(input);

/** The old pool drains after the response, so the caller never waits for its slow statements. */
export const evictSource = (row: DataSourceRow) => {
  const draining = evictExternalPool(cacheKeyOf(row));
  scheduleBackground(() => draining, `release the connection of data source ${row.id}`);
};
