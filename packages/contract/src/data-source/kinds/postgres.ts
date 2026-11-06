/**
 * The Postgres kind: a database people connect. Its settings (`postgresConnection`) are stored
 * as they are and shown to those who may manage credentials; its password (`postgresCredentials`)
 * is sealed and never returned.
 */
import { z } from "zod";

import { defineDataSourceKind } from "../kind";

/** A Postgres identifier (a database, user, schema or table name). */
export const identifierSchema = z.string().trim().min(1).max(63);

export const hostSchema = z
  .string()
  .trim()
  .min(1, "Host is required")
  .max(253, "Host must be at most 253 characters")
  .refine((host) => !/[/,@?#\s]/u.test(host), "Host must be a bare host name or IP address")
  // One colon means `host:port`; IPv6 literals have at least two.
  .refine((host) => host.split(":").length !== 2, "Put the port in the port field, not the host");

/** A database password: write-only, never returned or echoed. */
export const passwordSchema = z
  .string()
  .max(1000)
  .meta({ writeOnly: true })
  .describe("The database user's password (write-only)");

/** One or more PEM certificates, nothing else (whitespace between them aside). */
const PEM_CERTIFICATES =
  /^-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----(?:\s+-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----)*$/u;

/**
 * TLS: `verify-full` checks the certificate chain (against `ca` when set, else the system CAs)
 * and the host name; `disable` sends everything in the clear and is refused in production.
 */
export const POSTGRES_SSL_MODES = ["verify-full", "disable"] as const;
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
  database: identifierSchema,
  host: hostSchema,
  kind: z.literal("postgres"),
  port: z.number().int().min(1).max(65_535).default(5432),
  sslMode: z
    .enum(POSTGRES_SSL_MODES, {
      error: "sslMode is verify-full (add ca for a private CA) or disable (development only)",
    })
    .default("verify-full"),
  username: identifierSchema,
});
export type PostgresConnection = z.output<typeof postgresConnection>;

export const postgresCredentials = z.object({ password: passwordSchema });

export const postgresConnectionInput = postgresConnection.extend(postgresCredentials.shape);

export const postgresKind = defineDataSourceKind({
  capabilities: { ddl: false },
  connect: { credentials: postgresCredentials },
  connection: postgresConnection,
  description:
    "A Postgres database you connected. Records are read live; dataembed never copies rows or alters your tables — fields you add are stored in dataembed.",
  icon: "database",
  id: "postgres",
  title: "PostgreSQL",
});
