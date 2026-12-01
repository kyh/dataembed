import { z } from "zod";

import type { JsonObject } from "../value/value-schema.ts";

export const identifierSchema = z.string().trim().min(1).max(63);

const hostSchema = z
  .string()
  .trim()
  .min(1, "Host is required")
  .max(253, "Host must be at most 253 characters")
  .refine((host) => !/[/,@?#\s]/u.test(host), "Host must be a bare host name or IP address")
  .refine((host) => host.split(":").length !== 2, "Put the port in the port field, not the host");

const passwordSchema = z
  .string()
  .max(1000)
  .meta({ writeOnly: true })
  .describe("The database user's password (write-only)");

const PEM_CERTIFICATES =
  /^-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----(?:\s+-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----)*$/u;

const POSTGRES_SSL_MODES = ["verify-full", "disable"] as const;

export type PostgresSslMode = (typeof POSTGRES_SSL_MODES)[number];

export const postgresConnection = z.object({
  ca: z
    .string()
    .trim()
    .max(262_144)
    .regex(PEM_CERTIFICATES, "ca is one or more PEM certificates (-----BEGIN CERTIFICATE-----)")
    .nullable()
    .default(null)
    .describe(
      "PEM CA certificate(s) the server's chain must lead to; when set, only these are trusted",
    ),
  database: identifierSchema.describe("The database's name on the server, e.g. postgres"),
  host: hostSchema.describe(
    "The server's host name or IP address, without scheme or port, e.g. db.example.com",
  ),
  port: z.number().int().min(1).max(65_535).default(5432).describe("The server's TCP port"),
  sslMode: z
    .enum(POSTGRES_SSL_MODES, {
      error:
        "sslMode is verify-full (add ca for a private CA) or disable (development, or through a bridge)",
    })
    .default("verify-full")
    .describe(
      "verify-full: TLS, checking the server's certificate and host name; disable: no TLS, refused in production",
    ),
  username: identifierSchema.describe("The database user to connect as"),
});

export type PostgresConnection = z.output<typeof postgresConnection>;

export const postgresCredentials = z.object({ password: passwordSchema });

export const connectionInput = postgresConnection
  .extend(postgresCredentials.shape)
  .describe("Where the Postgres server is and the user to connect as, password included");

export type ConnectionInput = z.output<typeof connectionInput>;

/** Each part parsed by its own schema, so the settings never carry the password. */
export const storedPartsOf = (input: ConnectionInput) => {
  const connection: JsonObject = postgresConnection.parse(input);
  const credentials: JsonObject = postgresCredentials.parse(input);

  return { connection, credentials };
};

export const connectionOfStored = (stored: JsonObject) => postgresConnection.parse(stored);

/**
 * A database as the `postgres://` URL a person pastes, never with a password: an IPv6 address in
 * brackets (`postgres://[::1]:5432/crm`), the user and database encoded, each left out when unknown.
 */
export const postgresUrlOf = (parts: {
  database: string | null;
  host: string;
  port: number;
  user: string | null;
}) => {
  const host =
    parts.host.includes(":") && !parts.host.startsWith("[") ? `[${parts.host}]` : parts.host;

  const user = parts.user === null ? "" : `${encodeURIComponent(parts.user)}@`;
  const database = parts.database === null ? "" : `/${encodeURIComponent(parts.database)}`;

  return `postgres://${user}${host}:${parts.port}${database}`;
};
