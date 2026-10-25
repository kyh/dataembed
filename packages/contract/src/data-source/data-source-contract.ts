import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { protectedBase } from "../base";
import type { CrmObject } from "../object/object-schema";
import type { DataSource, IntrospectedTable, TestConnectionResult } from "./data-source-schema";
import {
  createDataSourceInput,
  dataSourceIdInput,
  importTablesInput,
  testDataSourceInput,
  updateDataSourceInput,
} from "./data-source-schema";

export const dataSourceContract = {
  create: protectedBase
    .meta(
      openapi({
        description:
          "Connects a Postgres database. The connection is tested first and the password is stored encrypted; it is never returned.",
        summary: "Connect a data source",
      }),
    )
    .input(createDataSourceInput)
    .output(type<{ dataSource: DataSource }>()),

  delete: protectedBase
    .meta(
      openapi({
        description:
          "Disconnects a data source and deletes its objects, views and overlay values from dataembed. The database itself is not touched. The managed source cannot be deleted.",
        summary: "Disconnect a data source",
      }),
    )
    .input(dataSourceIdInput)
    .output(type<{ deleted: boolean }>()),

  get: protectedBase
    .meta(openapi({ summary: "Get a data source" }))
    .input(dataSourceIdInput)
    .output(type<{ dataSource: DataSource }>()),

  importTables: protectedBase
    .meta(
      openapi({
        description:
          "Exposes tables of a connected database as CRM objects, with attributes and relations derived from introspection.",
        summary: "Import tables as objects",
      }),
    )
    .input(importTablesInput)
    .output(type<{ objects: CrmObject[] }>()),

  introspect: protectedBase
    .meta(
      openapi({
        description:
          "Reads the database catalog: tables, columns, keys, foreign keys and row estimates, with the attribute type each column maps to.",
        summary: "Introspect a data source",
      }),
    )
    .input(dataSourceIdInput)
    .output(type<{ tables: IntrospectedTable[] }>()),

  list: protectedBase
    .meta(openapi({ summary: "List data sources" }))
    .output(type<{ dataSources: DataSource[] }>()),

  sync: protectedBase
    .meta(
      openapi({
        description:
          "Re-introspects imported tables: adds new columns as attributes and flags removed ones as missing. Never deletes metadata.",
        summary: "Sync a data source",
      }),
    )
    .input(dataSourceIdInput)
    .output(type<{ added: number; missing: number }>()),

  test: protectedBase
    .meta(
      openapi({
        description:
          "Tests a stored data source or unsaved connection details. Errors are normalized (auth, tls, unreachable, timeout, …).",
        summary: "Test a connection",
      }),
    )
    .input(testDataSourceInput)
    .output(type<TestConnectionResult>()),

  update: protectedBase
    .meta(openapi({ summary: "Update a data source" }))
    .input(updateDataSourceInput)
    .output(type<{ dataSource: DataSource }>()),
};
