import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {},
  description: "Connect a Postgres database and work with its tables as objects, read live.",
  icon: "database",
  id: "postgres-source",
  name: "PostgreSQL",
  tier: "core",
});
