import { z } from "zod";

import type { AttributeType } from "../crm/attribute-schema";

export const DATA_SOURCE_KINDS = ["managed", "postgres"] as const;
export type DataSourceKind = (typeof DATA_SOURCE_KINDS)[number];

/**
 * TLS mode. `verify-full` checks the certificate chain and host name (system CAs plus an optional
 * CA); `require` encrypts without verifying (MITM-able, warned in the UI); `disable` is refused in
 * production.
 */
export const SSL_MODES = ["verify-full", "require", "disable"] as const;
const sslModeSchema = z.enum(SSL_MODES);
export type SslMode = z.infer<typeof sslModeSchema>;

export const ACCESS_MODES = ["read_only", "read_write"] as const;
const accessModeSchema = z.enum(ACCESS_MODES);
export type AccessMode = z.infer<typeof accessModeSchema>;

export const DATA_SOURCE_STATUSES = ["ok", "error"] as const;
export type DataSourceStatus = (typeof DATA_SOURCE_STATUSES)[number];

const hostSchema = z
  .string()
  .trim()
  .min(1, "Host is required")
  .max(253, "Host must be at most 253 characters")
  .refine((host) => !/[/,@?#\s]/u.test(host), "Host must be a bare host name or IP address")
  // One colon means `host:port`; IPv6 literals have at least two.
  .refine((host) => host.split(":").length !== 2, "Put the port in the port field, not the host");

const identifierSchema = z.string().trim().min(1).max(63);

/** A database password: write-only, never returned or echoed. */
const passwordSchema = z
  .string()
  .max(1000)
  .meta({ writeOnly: true })
  .describe("The database user's password (write-only)");

const portSchema = z.number().int().min(1).max(65_535);

const schemasSchema = z
  .array(identifierSchema)
  .min(1)
  .max(20)
  .describe("Postgres schemas whose tables can be imported");

/**
 * A data source of the workspace: its id or its name, matched as names compare (case, width and
 * invisible characters aside; names are unique per workspace by that rule).
 */
const dataSourceRefSchema = z.string().trim().min(1).max(100).describe("Data source id or name");

/** Where a database is and how to sign in to it. */
const endpointFields = {
  database: identifierSchema,
  host: hostSchema,
  password: passwordSchema,
  port: portSchema.default(5432),
  sslMode: sslModeSchema.default("verify-full"),
  username: identifierSchema,
};

/** Connection details to test before saving them. */
export const connectionInput = z.object({
  ...endpointFields,
  accessMode: accessModeSchema.default("read_only"),
  schemas: schemasSchema.default(["public"]),
});
export type ConnectionInput = z.infer<typeof connectionInput>;

export const createDataSourceInput = connectionInput.extend({
  name: z.string().trim().min(1, "Name is required").max(80),
});
export type CreateDataSourceInput = z.infer<typeof createDataSourceInput>;

/**
 * What a connected source is called and what of it the workspace may use. Omitted fields keep
 * their stored value. The connection itself changes with `updateConnection`, which takes these
 * too.
 */
export const updateDataSourceInput = z.object({
  accessMode: accessModeSchema
    .optional()
    .describe("read_write lets the CRM create, edit and delete rows in this database"),
  dataSource: dataSourceRefSchema,
  name: z.string().trim().min(1).max(80).optional(),
  schemas: schemasSchema.optional(),
});
export type UpdateDataSourceInput = z.infer<typeof updateDataSourceInput>;

/**
 * A connected source's new endpoint, with its password (always required: the stored one is never
 * sent to a host other than the one it was entered for), and any of `updateDataSourceInput`'s
 * settings, saved with it in one go. The new connection is tested, with those settings, before
 * anything is saved.
 */
export const updateConnectionInput = updateDataSourceInput.extend({
  database: identifierSchema,
  host: hostSchema,
  password: passwordSchema,
  port: portSchema,
  sslMode: sslModeSchema,
  username: identifierSchema,
});
export type UpdateConnectionInput = z.infer<typeof updateConnectionInput>;

export const dataSourceRefInput = z.object({ dataSource: dataSourceRefSchema });

const tableRefSchema = z.object({ schema: identifierSchema, table: identifierSchema });

export const introspectInput = dataSourceRefInput.extend({
  tables: z
    .array(tableRefSchema)
    .min(1)
    .max(50)
    .optional()
    .describe("Only these tables (default: every table of the source's schemas)"),
});
export type IntrospectInput = z.infer<typeof introspectInput>;

export const importTablesInput = dataSourceRefInput.extend({
  tables: z.array(tableRefSchema).min(1).max(200),
});
export type ImportTablesInput = z.infer<typeof importTablesInput>;

/**
 * A data source as the workspace sees it; never the password or its ciphertext. The connection
 * fields (`host`, `port`, `database`, `username`, `sslMode`) are filled only for owners and admins
 * whose call may manage credentials (`credentials:manage`), and null otherwise (and for the
 * managed source, which has none).
 */
export interface DataSource {
  accessMode: AccessMode;
  checkedAt: string | null;
  createdAt: string;
  database: string | null;
  hasPassword: boolean;
  host: string | null;
  id: string;
  introspectedAt: string | null;
  kind: DataSourceKind;
  lastError: string | null;
  name: string;
  objectCount: number;
  /**
   * Writes of its objects whose change reached the database (or may have) and whose activity and
   * field values are still being recorded: they are recorded the next time the workspace is used
   * and the database answers. One that stays above zero means the database can't be reached, or
   * can't tell whether those writes committed yet.
   */
  pendingWrites: number;
  port: number | null;
  schemas: string[];
  sslMode: SslMode | null;
  status: DataSourceStatus;
  username: string | null;
}

/** Normalized connection failure — raw driver errors never reach the client. */
export type ConnectionErrorKind =
  | "auth"
  | "tls"
  | "unreachable"
  | "timeout"
  | "blocked_host"
  | "database_not_found"
  | "permission"
  | "unknown";

export type TestConnectionResult =
  | {
      /**
       * Functions record writes need that the role can't run (`pg_advisory_xact_lock(bigint)`,
       * `txid_status(bigint)`, …): writes on a read-write source fail until they are granted.
       */
      missingWriteFunctions: string[];
      ok: true;
      /** True when the role is a superuser or bypasses RLS — the UI recommends a dedicated role. */
      overprivileged: boolean;
      readOnly: boolean;
      serverVersion: number;
    }
  | { kind: ConnectionErrorKind; message: string; ok: false };

export interface IntrospectedColumn {
  attributeType: AttributeType;
  isArray: boolean;
  isGenerated: boolean;
  isNullable: boolean;
  isPrimaryKey: boolean;
  name: string;
  pgType: string;
  /** Present when the column is (part of) a foreign key. */
  references: { schema: string; table: string; column: string } | null;
}

/** What a table's relation is (`pg_class.relkind`); foreign tables are read-only. */
export const RELATION_KINDS = [
  "table",
  "partitioned_table",
  "view",
  "materialized_view",
  "foreign_table",
] as const;

export interface IntrospectedTable {
  approxRows: number | null;
  columns: IntrospectedColumn[];
  comment: string | null;
  /** Object id when this table is already imported. */
  importedObjectId: string | null;
  kind: (typeof RELATION_KINDS)[number];
  name: string;
  primaryKey: string[] | null;
  privileges: { delete: boolean; insert: boolean; select: boolean; update: boolean };
  schema: string;
}
