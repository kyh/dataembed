/**
 * The reader conformance suite (`conformance/reader-suite.ts`) against Postgres: the dataset is
 * created in a throwaway `crm_cf_<hex>` schema of the customer database
 * (`testing/connected-source.ts`), read through a read-only external source.
 */
import "../../testing/test-env";

import { randomBytes, randomUUID } from "node:crypto";
import { describe } from "node:test";

import postgres from "postgres";

import { customerDatabaseUrl, customerEndpoint } from "../../testing/connected-source";
import { dbSuiteSkip } from "../../testing/db-suite";
import type { DatasetTable, DatasetValue, NeutralType } from "../conformance/dataset";
import { readerConformance } from "../conformance/reader-suite";
import { createExternalSource } from "./open";
import { closeExternalPools } from "./pool-cache";
import { arrayLiteral, quoteIdent } from "./sql";
import { postgresTypeMap } from "./type-map";

/** How Postgres spells each neutral type. */
const POSTGRES_TYPES: Record<NeutralType, string> = {
  bigint: "int8",
  boolean: "bool",
  date: "date",
  decimal: "numeric",
  integer: "int4",
  json: "jsonb",
  text: "text",
  textArray: "text[]",
  timestamp: "timestamptz",
  uuid: "uuid",
};

/** A cell as the text its column's type parses. */
const textOf = (value: DatasetValue) => (Array.isArray(value) ? arrayLiteral(value) : value);

describe("postgres reader conformance", { skip: dbSuiteSkip }, () => {
  const schema = `crm_cf_${randomBytes(4).toString("hex")}`;
  const admin = postgres(customerDatabaseUrl(), { max: 1, onnotice: () => null });

  const createTable = async (table: DatasetTable) => {
    const name = `${quoteIdent(schema)}.${quoteIdent(table.name)}`;
    const columns = table.columns.map(
      (column) => `${quoteIdent(column.name)} ${POSTGRES_TYPES[column.type]}`,
    );
    const key = table.key ? [`PRIMARY KEY (${table.key.map(quoteIdent).join(", ")})`] : [];
    await admin.unsafe(`CREATE TABLE ${name} (${[...columns, ...key].join(", ")})`);
    const names = table.columns.map((column) => quoteIdent(column.name)).join(", ");
    const values = table.columns
      .map((column, index) => `$${index + 1}::text::${POSTGRES_TYPES[column.type]}`)
      .join(", ");
    for (const row of table.rows) {
      await admin.unsafe(`INSERT INTO ${name} (${names}) VALUES (${values})`, row.map(textOf));
    }
  };

  readerConformance({
    close: async () => {
      await admin.unsafe(`DROP SCHEMA IF EXISTS ${quoteIdent(schema)} CASCADE`);
      await admin.end();
      await closeExternalPools();
    },
    open: async (dataset) => {
      await admin.unsafe(`CREATE SCHEMA ${quoteIdent(schema)}`);
      for (const table of dataset) {
        await createTable(table);
      }
      const { password, ...endpoint } = customerEndpoint();
      const source = createExternalSource(
        {
          ...endpoint,
          accessMode: "read_only",
          ca: null,
          cacheKey: `conformance:${randomUUID()}`,
          maxConnections: 2,
          password: () => password,
          sslMode: "disable",
          statementTimeoutMs: 5000,
        },
        { allowPrivateHosts: true },
      );
      return { reader: source.reader, schema, typeMap: postgresTypeMap };
    },
  });
});
