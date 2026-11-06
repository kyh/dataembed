/**
 * PostgreSQL: a database people connect. The kind's declaration is the contract's
 * (`postgresKind`); its server half is the service's (`datasource/kinds/postgres.ts`); this plugin
 * contributes it and binds the UI people connect and edit one with (`./app`).
 */
import { postgresKind } from "@repo/contract/data-source/kinds/postgres";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: { dataSourceKinds: [postgresKind] },
  description: "Connect your own Postgres: records are read and written live, never copied.",
  icon: "database",
  id: "postgres-source",
  name: "PostgreSQL",
  tier: "core",
});
