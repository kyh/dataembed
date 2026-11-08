/**
 * The test customer database (TEST_DATASOURCE_URL, else TEST_POSTGRES_URL): where integration
 * tests make the schemas their data sources connect to. Only for `*.test.ts` files that run
 * against a real Postgres.
 */
import postgres from "postgres";

/** The customer database's URL (for a proxy in front of it, see `pg-proxy.ts`). */
export const customerDatabaseUrl = () =>
  process.env.TEST_DATASOURCE_URL ??
  process.env.TEST_POSTGRES_URL ??
  "postgresql://placeholder@127.0.0.1:5432/placeholder";

/** Where the customer database is and who connects to it, decoded from its URL. */
export const customerEndpoint = () => {
  const url = new URL(customerDatabaseUrl());
  return {
    database: decodeURIComponent(url.pathname.slice(1)),
    host: url.hostname,
    password: decodeURIComponent(url.password),
    port: Number(url.port || "5432"),
    username: decodeURIComponent(url.username),
  };
};

/**
 * Connection details for the customer database, as `dataSources.create` takes them (the nested
 * `connection`, TLS off: a local server); `via` reaches it through another host and port (a
 * proxy in front of it).
 */
export const customerConnection = (schema: string, via?: { host: string; port: number }) => ({
  accessMode: "read_write" as const,
  connection: {
    ...customerEndpoint(),
    ...via,
    ca: null,
    sslMode: "disable" as const,
  },
  schemas: [schema],
});

let admin: postgres.Sql | null = null;

/** A connection of the suite's own to the customer database, for setup and teardown. */
export const customerAdmin = () => {
  admin ??= postgres(customerDatabaseUrl(), { max: 2, onnotice: () => null });
  return admin;
};

/** Ends `customerAdmin`'s connection, if one was opened. */
export const closeCustomerAdmin = async () => {
  const open = admin;
  admin = null;
  await open?.end({ timeout: 2 });
};
