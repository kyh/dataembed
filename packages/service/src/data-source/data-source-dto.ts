// WARNING: build every client-facing shape field by field, never a whole row, so `data_sources.secrets` stays on the server.
import type { SourceBridge } from "@repo/contract/bridge/bridge-schema";
import { connectionOfStored } from "@repo/contract/data-source/postgres-connection";
import type { dataSources } from "@repo/db/drizzle-schema";

import { sourceHealthOf } from "./source-health.ts";

export type DataSourceRow = typeof dataSources.$inferSelect;

/**
 * `connection: false` (members) nulls where it connects, keeping what it is and how it's doing.
 * A demo's connection is dataembed's, so it is null for everyone.
 */
export const toDataSource = async (
  row: DataSourceRow,
  counts: { objects: number },
  { connection }: { connection: boolean },
  bridge: SourceBridge | null,
) => ({
  accessMode: row.accessMode,
  bridge,
  checkedAt: row.checkedAt.toISOString(),
  connection: connection && row.demoBuiltAt === null ? connectionOfStored(row.connection) : null,
  createdAt: row.createdAt.toISOString(),
  health: await sourceHealthOf(row, bridge),
  id: row.id,
  introspectedAt: row.introspectedAt?.toISOString() ?? null,
  name: row.name,
  objectCount: counts.objects,
  demo: row.demoBuiltAt === null ? null : { builtAt: row.demoBuiltAt.toISOString() },
  schemas: row.schemas,
  secretsSet: row.secrets !== null,
});
