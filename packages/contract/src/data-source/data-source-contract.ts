import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { InvalidationTarget } from "../access.ts";
import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
import { SCHEMA_READS } from "../object/object-contract.ts";
import {
  connectDataSourceInput,
  dataSourceRefInput,
  dataSourceSchema,
  dataSourceSyncSchema,
  setPasswordInput,
  sourceTablesSchema,
  testConnectionInput,
  testConnectionResultSchema,
  updateConnectionInput,
  updateDataSourceInput,
} from "./data-source-schema.ts";

export const SOURCE_READS = [
  "dataSources",
  ...SCHEMA_READS,
  "actions.list",
  "workspaces.get",
] as const satisfies readonly InvalidationTarget[];

export const dataSourceContract = {
  connect: workspaceBase
    .meta(
      openapi({
        description:
          "Connects a Postgres database: connection is tested first, then saved, the password encrypted and never returned. sslMode verify-full (the default) checks the certificate chain and host name, against ca (a PEM CA certificate) when given; disable is for development, or a local source (bridge: a database only one computer reaches, by the host and port it reaches it at; its statements run there, and a password given is kept on that computer, never here). Every table of its schemas becomes an object. accessMode is read_write by default (read_only: no row changes; schema_write: schema changes too). A password typed in a conversation passes through it: offer Settings → Data sources too.",
        summary: "Connect a data source",
      }),
      access({
        callers: "agents",
        invalidates: SOURCE_READS,
        irreversible: true,
        kind: "write",
        openWorld: true,
        scope: "admin",
      }),
    )
    .input(connectDataSourceInput)
    .output(z.object({ dataSource: dataSourceSchema })),

  connectSample: workspaceBase
    .meta(
      openapi({
        description:
          "Gives the workspace the sample database: its own Sales schema (companies, people, deals, with a Pipeline board) on dataembed's sample server, rows and schema changeable. It stays after the workspace connects its own database, until disconnected. Calling it again returns the same one. It fails with no sample server here (data_sources_list says). If its first sync failed (no objects), data_sources_sync sets it up.",
        summary: "Use the sample database",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: SOURCE_READS,
        kind: "write",
        scope: "admin",
      }),
    )
    .output(z.object({ dataSource: dataSourceSchema })),

  disconnect: workspaceBase
    .meta(
      openapi({
        description:
          "Disconnects a data source: its objects, views and activity in dataembed are deleted; a database people connected is not touched, while the sample database is dropped. It can't be undone: confirm with the user first.",
        summary: "Disconnect a data source",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: [...SOURCE_READS, "activity"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(dataSourceRefInput)
    .output(z.object({ deleted: z.boolean() })),

  get: workspaceBase
    .meta(
      openapi({
        description: "One data source by name or id, as data_sources_list shows it.",
        summary: "Get a data source",
      }),
      access(AGENT_READ),
    )
    .input(dataSourceRefInput)
    .output(z.object({ dataSource: dataSourceSchema })),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's data sources (the sample too, if used): access mode, schemas, object count and health (ok; syncing; sync_failed: sync it; connection_failed: test it, or update its connection; credentials_unreadable: update its connection), and whether the sample is offered. Connection details need the admin scope.",
        summary: "List data sources",
      }),
      access(AGENT_READ),
    )
    .output(
      z.object({
        dataSources: z.array(dataSourceSchema),
        sample: z.object({ available: z.boolean() }),
      }),
    ),

  setPassword: workspaceBase
    .meta(
      openapi({
        description:
          "Gives a local source's computer the password its database asks for (health connection_failed, kind needs_password): sent to that computer's bridge, which keeps it (the Mac app's Keychain, the CLI's own file) and signs in with it from then on. dataembed's server stores none. Replaces the one kept there. A password typed in a conversation passes through it: offer the source's page too.",
        summary: "Give a local source its password",
      }),
      access({
        callers: "agents",
        invalidates: [...SOURCE_READS, "records"],
        irreversible: true,
        kind: "write",
        openWorld: true,
        scope: "admin",
      }),
    )
    .input(setPasswordInput)
    .output(z.object({ dataSource: dataSourceSchema })),

  sync: workspaceBase
    .meta(
      openapi({
        description:
          "Reads a data source's tables again: new tables become objects, new columns fields, and removed tables and columns are flagged missing (nothing is deleted). Tables are also read again on their own when last read over 5 minutes ago or a query found one changed. Its outcome is recorded in the source's health. A sample's first objects also get its icons, field formats and views.",
        summary: "Sync a data source",
      }),
      access({
        callers: "agents",
        invalidates: SOURCE_READS,
        kind: "write",
        openWorld: true,
        scope: "admin",
      }),
    )
    .input(dataSourceRefInput)
    .output(dataSourceSyncSchema),

  tables: workspaceBase
    .meta(
      openapi({
        description:
          "A data source's tables as SQL names them: each object's schema, table and the columns still in it, hidden ones included, and the schema an unqualified table name is read from.",
        summary: "List a data source's tables",
      }),
      access({
        callers: "people",
        kind: "read",
        reason:
          "Only the SQL console's completion reads it: workspaces_describe names every table and column.",
      }),
    )
    .input(dataSourceRefInput)
    .output(sourceTablesSchema),

  test: workspaceBase
    .meta(
      openapi({
        description:
          "Tests a data source's stored connection and records the outcome on it; failures say why (auth, tls, unreachable, timeout, …). To test details before saving them, use data_sources_test_connection.",
        summary: "Test a data source",
      }),
      access({
        callers: "agents",
        invalidates: ["dataSources"],
        kind: "write",
        openWorld: true,
        scope: "admin",
      }),
    )
    .input(dataSourceRefInput)
    .output(testConnectionResultSchema),

  testConnection: workspaceBase
    .meta(
      openapi({
        description:
          "Tests connection details before saving them; nothing is stored here (a local source's password given is kept on its computer). It answers the server and any warnings (an overprivileged user, writes asked of a replica, schema_write asked of a user that can't create in the schemas); failures say why (auth, tls, unreachable, timeout, …). data_sources_test tests a saved one.",
        summary: "Test connection details",
      }),
      access({
        callers: "agents",
        kind: "read",
        openWorld: true,
        scope: "admin",
      }),
    )
    .input(testConnectionInput)
    .output(testConnectionResultSchema),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Renames a connected data source or changes the schemas its tables come from (the tables of a new schema become objects). Its access mode changes with data_sources_update_connection. The sample database can't be changed.",
        summary: "Update a data source",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: SOURCE_READS,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(updateDataSourceInput)
    .output(z.object({ dataSource: dataSourceSchema })),

  updateConnection: workspaceBase
    .meta(
      openapi({
        description:
          "Points a connected data source at another host, database or user, or changes its TLS or access mode (read_only: no row changes; read_write: rows; schema_write: rows and schema), and renames it or changes its schemas in the same save if given. The password is always required, even for the access mode alone; the connection is tested before anything is saved. The sample database can't be changed.",
        summary: "Update a data source's connection",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: SOURCE_READS,
        irreversible: true,
        kind: "write",
        openWorld: true,
        scope: "admin",
      }),
    )
    .input(updateConnectionInput)
    .output(z.object({ dataSource: dataSourceSchema })),
};
