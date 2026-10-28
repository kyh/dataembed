import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { AgentAccess } from "../access";
import { access } from "../access";
import { protectedBase } from "../base";
import type { CrmObject } from "../object/object-schema";
import type { DataSource, IntrospectedTable, TestConnectionResult } from "./data-source-schema";
import {
  connectionInput,
  createDataSourceInput,
  dataSourceRefInput,
  importTablesInput,
  introspectInput,
  updateConnectionInput,
  updateDataSourceInput,
} from "./data-source-schema";

const schemaReads: AgentAccess = {
  callers: "agents",
  idempotent: true,
  kind: "read",
  role: "member",
  scope: "schema:read",
};

export const dataSourceContract = {
  create: protectedBase
    .meta(
      openapi({
        description:
          "Connects a Postgres database: the details are tested first, then saved, the password encrypted and never returned. Then import its tables with data_sources_introspect and data_sources_import_tables. It starts read-only. A password typed in a conversation passes through it: offer Settings → Data sources too.",
        summary: "Connect a data source",
      }),
      access({
        callers: "agents",
        kind: "write",
        openWorld: true,
        role: "admin",
        scope: "credentials:manage",
      }),
    )
    .input(createDataSourceInput)
    .output(type<{ dataSource: DataSource }>()),

  delete: protectedBase
    .meta(
      openapi({
        description:
          "Disconnects a data source: its objects, views and the field values stored in dataembed are deleted; the database itself is not touched. The workspace's managed source can't be disconnected. It can't be undone: confirm with the user first.",
        summary: "Disconnect a data source",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        kind: "write",
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(dataSourceRefInput)
    .output(type<{ deleted: boolean }>()),

  get: protectedBase
    .meta(
      openapi({
        description: "One data source by name or id, as data_sources_list shows it.",
        summary: "Get a data source",
      }),
      access(schemaReads),
    )
    .input(dataSourceRefInput)
    .output(type<{ dataSource: DataSource }>()),

  importTables: protectedBase
    .meta(
      openapi({
        description:
          "Imports tables of a connected database as objects, with attributes and references derived from its columns and foreign keys. Name tables as data_sources_introspect lists them.",
        summary: "Import tables as objects",
      }),
      access({
        callers: "agents",
        kind: "write",
        openWorld: true,
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(importTablesInput)
    .output(type<{ objects: CrmObject[] }>()),

  introspect: protectedBase
    .meta(
      openapi({
        description:
          "Reads a connected database's catalog. Without tables: every table of its schemas with its key, column count, row estimate and whether it is imported (only their names, when there are too many to list so). With tables: those tables' columns, the attribute type each maps to, and their foreign keys.",
        summary: "Introspect a data source",
      }),
      access({
        callers: "agents",
        kind: "read",
        openWorld: true,
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(introspectInput)
    .output(type<{ tables: IntrospectedTable[] }>()),

  list: protectedBase
    .meta(
      openapi({
        description:
          "The workspace's data sources (its managed database and every connected Postgres) with status, last error, access mode, schemas and object count. Connection details only for owners and admins with credentials:manage.",
        summary: "List data sources",
      }),
      access(schemaReads),
    )
    .input(z.object({}))
    .output(type<{ dataSources: DataSource[] }>()),

  sync: protectedBase
    .meta(
      openapi({
        description:
          "Reads an imported database's tables again: new columns become attributes and removed ones are flagged missing (nothing is deleted).",
        summary: "Sync a data source",
      }),
      access({
        callers: "agents",
        kind: "write",
        openWorld: true,
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(dataSourceRefInput)
    .output(type<{ added: number; missing: number }>()),

  test: protectedBase
    .meta(
      openapi({
        description:
          "Tests a data source's stored connection and records the outcome on it; failures say why (auth, tls, unreachable, timeout, …). To test details before saving them, use data_sources_test_connection.",
        summary: "Test a data source",
      }),
      access({
        callers: "agents",
        kind: "read",
        openWorld: true,
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(dataSourceRefInput)
    .output(type<TestConnectionResult>()),

  testConnection: protectedBase
    .meta(
      openapi({
        description:
          "Tests connection details you pass, before saving them; nothing is stored. Failures say why (auth, tls, unreachable, timeout, …). To test a saved data source, use data_sources_test.",
        summary: "Test connection details",
      }),
      access({
        callers: "agents",
        kind: "read",
        openWorld: true,
        role: "admin",
        scope: "credentials:manage",
      }),
    )
    .input(connectionInput)
    .output(type<TestConnectionResult>()),

  update: protectedBase
    .meta(
      openapi({
        description:
          "Renames a connected data source, changes the schemas its tables come from, or its access mode: read_write lets dataembed change rows in that database, read_only stops it.",
        summary: "Update a data source",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(updateDataSourceInput)
    .output(type<{ dataSource: DataSource }>()),

  updateConnection: protectedBase
    .meta(
      openapi({
        description:
          "Points a connected data source at another host, database or user. The password is always required, and the new connection is tested before it is saved.",
        summary: "Change a data source's connection",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        kind: "write",
        openWorld: true,
        role: "admin",
        scope: "credentials:manage",
      }),
    )
    .input(updateConnectionInput)
    .output(type<{ dataSource: DataSource }>()),
};
