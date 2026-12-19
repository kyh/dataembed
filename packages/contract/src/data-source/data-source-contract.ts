import { z } from "zod";

import { AGENT_READ, agentWrite } from "../access.ts";
import type { InvalidationTarget } from "../access.ts";
import { workspaceProcedure } from "../base.ts";
import { SCHEMA_READS } from "../object/object-contract.ts";
import {
  connectDataSourceInput,
  connectDemoInput,
  dataSourceRefInput,
  dataSourceSchema,
  dataSourceSyncSchema,
  demoSummarySchema,
  setPasswordInput,
  sourceTablesSchema,
  testConnectionInput,
  testConnectionResultSchema,
  updateConnectionInput,
  updateDataSourceInput,
} from "./data-source-schema.ts";

const SOURCE_READS = [
  "dataSources",
  ...SCHEMA_READS,
  "actions.list",
  "workspaces.get",
] as const satisfies readonly InvalidationTarget[];

export const dataSourceContract = {
  connect: workspaceProcedure({
    summary: "Connect a data source",
    description:
      "Connects a Postgres database: connection is tested first, then saved, the password encrypted and never returned. sslMode verify-full (the default) checks the certificate chain and host name, against ca (a PEM CA certificate) when given; disable is for development, or a local source (bridge: a database only one computer reaches, by the host and port it reaches it at; its statements run there, and a password given is kept on that computer, never here). Every table of its schemas becomes an object. accessMode is read_write by default (read_only: no row changes); dataembed never changes the schema. A password typed in a conversation passes through it: offer Settings → Data sources too.",
    access: agentWrite("admin", SOURCE_READS, { irreversible: true, openWorld: true }),
  })
    .input(connectDataSourceInput)
    .output(z.object({ dataSource: dataSourceSchema })),

  connectDemo: workspaceProcedure({
    summary: "Use a demo database",
    description:
      "Gives the workspace a demo (data_sources_list lists them: a support desk, order ops, a sales pipeline, a VC's dealflow): its own schema on dataembed's demo server, its rows writable, with the demo's template installed over it. One demo per workspace: it stays after the workspace connects its own database, until disconnected. Calling again with the same demo returns it; another fails until the first is disconnected. It fails with no demo server here. If its first sync failed (no objects), data_sources_sync sets it up.",
    access: agentWrite("admin", [...SOURCE_READS, "plugins"], { idempotent: true }),
  })
    .input(connectDemoInput)
    .output(z.object({ dataSource: dataSourceSchema })),

  disconnect: workspaceProcedure({
    summary: "Disconnect a data source",
    description:
      "Disconnects a data source: its objects, views and activity in dataembed are deleted; a database people connected is not touched, while a demo database is dropped. It can't be undone: confirm with the user first.",
    access: agentWrite("admin", [...SOURCE_READS, "activity"], {
      destructive: true,
      idempotent: true,
      irreversible: true,
    }),
  })
    .input(dataSourceRefInput)
    .output(z.object({ deleted: z.boolean() })),

  get: workspaceProcedure({
    summary: "Get a data source",
    description: "One data source by name or id, as data_sources_list shows it.",
    access: AGENT_READ,
  })
    .input(dataSourceRefInput)
    .output(z.object({ dataSource: dataSourceSchema })),

  list: workspaceProcedure({
    summary: "List data sources",
    description:
      "The workspace's data sources (a demo too, if used): access mode, schemas, object count and health (ok; syncing; sync_failed: sync it; connection_failed: test it, or update its connection; credentials_unreadable: update its connection), and the demos offered, if a demo server is set up. Connection details need the admin scope.",
    access: AGENT_READ,
  }).output(
    z.object({
      dataSources: z.array(dataSourceSchema),
      demos: z.array(demoSummarySchema).describe("None when this server has no demo database"),
    }),
  ),

  setPassword: workspaceProcedure({
    summary: "Give a local source its password",
    description:
      "Gives a local source's computer the password its database asks for (health connection_failed, kind needs_password): sent to that computer's bridge, which keeps it (the Mac app's Keychain, the CLI's own file) and signs in with it from then on. dataembed's server stores none. Replaces the one kept there. A password typed in a conversation passes through it: offer the source's page too.",
    access: agentWrite("admin", [...SOURCE_READS, "records"], {
      irreversible: true,
      openWorld: true,
    }),
  })
    .input(setPasswordInput)
    .output(z.object({ dataSource: dataSourceSchema })),

  sync: workspaceProcedure({
    summary: "Sync a data source",
    description:
      "Reads a data source's tables again: new tables become objects, new columns fields, and removed tables and columns are flagged missing (nothing is deleted). Tables are also read again on their own when last read over 5 minutes ago or a query found one changed. Its outcome is recorded in the source's health. A demo's first objects also get its template: icons, field formats, views and pages.",
    access: agentWrite("admin", SOURCE_READS, { openWorld: true }),
  })
    .input(dataSourceRefInput)
    .output(dataSourceSyncSchema),

  tables: workspaceProcedure({
    summary: "List a data source's tables",
    description:
      "A data source's tables as SQL names them: each object's schema, table and the columns still in it, hidden ones included, and the schema an unqualified table name is read from.",
    access: {
      callers: "people",
      kind: "read",
      reason:
        "Only the SQL console's completion reads it: workspaces_describe names every table and column.",
    },
  })
    .input(dataSourceRefInput)
    .output(sourceTablesSchema),

  test: workspaceProcedure({
    summary: "Test a data source",
    description:
      "Tests a data source's stored connection and records the outcome on it; failures say why (auth, tls, unreachable, timeout, …). To test details before saving them, use data_sources_test_connection.",
    access: agentWrite("admin", ["dataSources"], { openWorld: true }),
  })
    .input(dataSourceRefInput)
    .output(testConnectionResultSchema),

  testConnection: workspaceProcedure({
    summary: "Test connection details",
    description:
      "Tests connection details before saving them; nothing is stored here (a local source's password given is kept on its computer). It answers the server and any warnings (an overprivileged user, writes asked of a replica); failures say why (auth, tls, unreachable, timeout, …). data_sources_test tests a saved one.",
    access: {
      callers: "agents",
      kind: "read",
      openWorld: true,
      scope: "admin",
    },
  })
    .input(testConnectionInput)
    .output(testConnectionResultSchema),

  update: workspaceProcedure({
    summary: "Update a data source",
    description:
      "Renames a connected data source or changes the schemas its tables come from (the tables of a new schema become objects). Its access mode changes with data_sources_update_connection. A demo database can't be changed.",
    access: agentWrite("admin", SOURCE_READS, { idempotent: true }),
  })
    .input(updateDataSourceInput)
    .output(z.object({ dataSource: dataSourceSchema })),

  updateConnection: workspaceProcedure({
    summary: "Update a data source's connection",
    description:
      "Points a connected data source at another host, database or user, or changes its TLS or access mode (read_only: no row changes; read_write: rows), and renames it or changes its schemas in the same save if given. The password is always required, even for the access mode alone; the connection is tested before anything is saved. A demo database can't be changed.",
    access: agentWrite("admin", SOURCE_READS, {
      destructive: true,
      idempotent: true,
      irreversible: true,
      openWorld: true,
    }),
  })
    .input(updateConnectionInput)
    .output(z.object({ dataSource: dataSourceSchema })),
};
