/**
 * PostgreSQL: how people connect a database. The connection is the contract's
 * (`postgres-connection.ts`) and the service opens it; this plugin binds the UI people connect
 * and edit one with (`./app`).
 */
import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {
    connectionForms: [
      {
        description:
          "A Postgres database you connect. Records are read and written live, never copied.",
        icon: "database",
        id: "postgres",
        title: "PostgreSQL",
      },
    ],
  },
  description: "Connect your own Postgres: records are read and written live, never copied.",
  icon: "database",
  id: "postgres-source",
  name: "PostgreSQL",
  tier: "core",
});
