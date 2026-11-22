import postgres from "postgres";

export const customerDatabaseUrl = () =>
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

export const customerEndpoint = () => endpointOf(customerDatabaseUrl());

export const customerConnection = (schema: string, via?: { host: string; port: number }) => ({
  accessMode: "read_write" as const,
  bridge: null,
  connection: {
    ...customerEndpoint(),
    ...via,
    ca: null,
    sslMode: "disable" as const,
  },
  schemas: [schema],
});

let admin: postgres.Sql | null = null;

export const customerAdmin = () => {
  admin ??= postgres(customerDatabaseUrl(), { max: 2, onnotice: () => null });

  return admin;
};

export const closeCustomerAdmin = async () => {
  const open = admin;
  admin = null;
  await open?.end({ timeout: 2 });
};
