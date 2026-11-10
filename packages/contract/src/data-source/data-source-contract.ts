import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { AgentAccess, ReadTarget } from "../access";
import { access } from "../access";
import { workspaceBase } from "../base";
import { SCHEMA_READS } from "../object/object-contract";
import {
  createDataSourceInput,
  dataSourceRefInput,
  dataSourceSchema,
  dataSourceSyncSchema,
  testConnectionInput,
  testConnectionResultSchema,
  updateConnectionInput,
  updateDataSourceInput,
} from "./data-source-schema";

const schemaReads: AgentAccess = {
  callers: "agents",
  idempotent: true,
  kind: "read",
  scope: "read",
};

const SOURCE_READS = [
  "dataSources",
  ...SCHEMA_READS,
  "workspace.get",
] as const satisfies readonly ReadTarget[];

export const dataSourceContract = {
  create: workspaceBase
    .meta(
      openapi({
        description:
          "Connects a Postgres database: connection is tested first, then saved, the password encrypted and never returned. sslMode verify-full (the default) checks the certificate chain and host name, against ca (a PEM CA certificate) when given; disable is for development only. Every table of its schemas becomes an object. accessMode is read_write by default (read_only: no row changes; schema_write: schema changes too). A password typed in a conversation passes through it: offer Settings → Data sources too.",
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
    .input(createDataSourceInput)
    .output(z.object({ dataSource: dataSourceSchema })),

  createSample: workspaceBase
    .meta(
      openapi({
        description:
          "Gives the workspace the sample database: a Sales schema (companies, people, deals, with a Pipeline board) of its own on dataembed's sample server, that it may change rows and schema of. It stays after the workspace connects its own database, until it is disconnected. Calling it again returns the same one. It fails when this deployment has no sample server (data_sources_list says whether it has one). If its first sync failed (no objects), data_sources_sync sets it up.",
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

  delete: workspaceBase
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
        // Its objects' records' activity goes with them.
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
      access(schemaReads),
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
      access(schemaReads),
    )
    .output(
      z.object({
        dataSources: z.array(dataSourceSchema),
        sample: z.object({ available: z.boolean() }),
      }),
    ),

  sync: workspaceBase
    .meta(
      openapi({
        description:
          "Reads a data source's tables again: new tables become objects, new columns attributes, and removed tables and columns are flagged missing (nothing is deleted). Tables are also read again on their own when they were last read over 5 minutes ago, or a query found one changed. Its outcome is recorded in the source's health. A sample's sync that creates its objects also sets up their icons, field formats and views, once.",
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

  test: workspaceBase
    .meta(
      openapi({
        description:
          "Tests a data source's stored connection and records the outcome on it; failures say why (auth, tls, unreachable, timeout, …). To test details before saving them, use data_sources_test_connection.",
        summary: "Test a data source",
      }),
      access({
        callers: "agents",
        // The outcome is recorded on the source: its health and when it was checked.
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
          "Tests connection details before saving them; nothing is stored. It answers the server and any warnings (an overprivileged user, writes asked of a read-only server or replica, schema_write asked of a user that can't create in the schemas); failures say why (auth, tls, unreachable, timeout, …). data_sources_test tests a saved one.",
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
          "Points a connected data source at another host, database or user, or changes its TLS or access mode (read_only: no row changes; read_write: rows; schema_write: rows and schema), and renames it or changes its schemas in the same save when given those. The password is always required, even for the access mode alone, and the connection is tested before anything is saved. The sample database can't be changed.",
        summary: "Change a data source's connection",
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
