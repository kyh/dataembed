/**
 * Every kind's settings as `data_source.connection` has stored them (without `kind`), oldest
 * first: each must still parse (`connectionOfStored`). A kind's settings schema only ever widens:
 * add a row here when it changes, never edit or remove one.
 */
import type { JsonObject } from "../../crm/value-schema";
import type { DataSourceKindId } from "../kinds";

export const STORED_CONNECTIONS = {
  managed: [{ schema: "ws_0b5e7e2a6f1c4d3e9a8b7c6d5e4f3a2b" }],
  postgres: [
    {
      ca: null,
      database: "crm",
      host: "db.example.com",
      port: 5432,
      sslMode: "verify-full",
      username: "dataembed_reader",
    },
    {
      ca: "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ2E=\n-----END CERTIFICATE-----",
      database: "analytics",
      host: "10.0.0.12",
      port: 6543,
      sslMode: "verify-full",
      username: "reader",
    },
    {
      ca: null,
      database: "dev",
      host: "localhost",
      port: 5432,
      sslMode: "disable",
      username: "postgres",
    },
  ],
} as const satisfies Record<DataSourceKindId, readonly JsonObject[]>;
