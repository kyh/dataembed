import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import postgres from "postgres";
import { z } from "zod";

/** Rows read straight from a database, as the JSON values they hold. */
export const jsonRows = (rows: readonly postgres.Row[]) => z.array(jsonObjectSchema).parse(rows);

export const sourceDatabaseUrl = () =>
  process.env.TEST_DATASOURCE_URL ??
  process.env.TEST_POSTGRES_URL ??
  "postgresql://placeholder@127.0.0.1:5432/placeholder";

/** A Postgres URL as a data source's connection fields. */
export const endpointOf = (postgresUrl: string) => {
  const url = new URL(postgresUrl);

  return {
    database: decodeURIComponent(url.pathname.slice(1)),
    host: url.hostname,
    password: decodeURIComponent(url.password),
    port: Number(url.port || "5432"),
    username: decodeURIComponent(url.username),
  };
};

export const sourceEndpoint = () => endpointOf(sourceDatabaseUrl());

export const sourceConnection = (schema: string, via?: { host: string; port: number }) => ({
  accessMode: "read_write" as const,
  bridge: null,
  connection: {
    ...sourceEndpoint(),
    ...via,
    ca: null,
    sslMode: "disable" as const,
  },
  schemas: [schema],
});

let admin: postgres.Sql | null = null;

export const sourceAdmin = () => {
  admin ??= postgres(sourceDatabaseUrl(), { max: 2, connection: { client_min_messages: "error" } });

  return admin;
};

export const closeSourceAdmin = async () => {
  const open = admin;
  admin = null;
  await open?.end({ timeout: 2 });
};
