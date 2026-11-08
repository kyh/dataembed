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

/** The connected databases, the objects made from their tables, and the home page's counts of both. */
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
          "Connects a Postgres database, its details given as connection: { host, port, database, username, password, sslMode, ca }: they are tested first, then saved, the password encrypted and never returned. sslMode is verify-full (the default: the certificate chain and host name are checked, against ca when given, the PEM CA certificate of a server whose certificate comes from its own CA) or disable (development only). Every table of its schemas then becomes an object. accessMode is read_write by default (read_only: no row changes; schema_write: schema changes too). A password typed in a conversation passes through it: offer Settings → Data sources too.",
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
          "Gives the workspace the sample database: a Sales schema (companies, people, deals, with a Pipeline board) of its own on dataembed's sample server, that it may change rows and schema of. It stays after the workspace connects its own database, until it is disconnected. Calling it again returns the same one. It fails when this deployment has no sample server (data_sources_list says whether it has one).",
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
        invalidates: [...SOURCE_READS, "records.activity"],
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
          "The workspace's data sources (every connected Postgres, and the sample database if it uses it) with status, last error, access mode, schemas and object count, and whether this deployment offers the sample database. Connection details only for owners and admins, with the admin scope.",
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
          "Reads a data source's tables again: new tables become objects, new columns attributes, and removed tables and columns are flagged missing (nothing is deleted). Tables are also read again on their own when they were last read over 5 minutes ago, or a query found one changed.",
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
        // The outcome is recorded on the source: its status, last error and when it was checked.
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
          "Tests connection details you pass, as connection: { host, port, database, username, password, sslMode, ca }, before saving them; nothing is stored. It answers the server and any warnings (an overprivileged user, schema_write asked of a user that can't create in the schemas); failures say why (auth, tls, unreachable, timeout, …). To test a saved data source, use data_sources_test.",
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
          "Points a connected data source at another host, database or user, or changes its TLS or its access mode (read_only: no row changes; read_write: rows; schema_write: rows and schema), as connection: { host, port, database, username, password, sslMode, ca } with accessMode, and renames it or changes its schemas in the same save when given those too. The password is always required, even to change only the access mode, and the new connection is tested with it before anything is saved. The sample database can't be changed.",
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
