import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {
    dataSourceTypes: [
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
