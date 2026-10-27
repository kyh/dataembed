import { z } from "zod";

import type { AttributeType } from "../crm/attribute-schema";

export const dataSourceKindSchema = z.enum(["managed", "postgres"]);
export type DataSourceKind = z.infer<typeof dataSourceKindSchema>;

/**
 * TLS mode. `verify-full` checks the certificate chain and host name (system CAs plus an optional
 * CA); `require` encrypts without verifying (MITM-able, warned in the UI); `disable` is refused in
 * production.
 */
export const sslModeSchema = z.enum(["verify-full", "require", "disable"]);
export type SslMode = z.infer<typeof sslModeSchema>;

export const accessModeSchema = z.enum(["read_only", "read_write"]);
export type AccessMode = z.infer<typeof accessModeSchema>;

export const dataSourceStatusSchema = z.enum(["ok", "error"]);
export type DataSourceStatus = z.infer<typeof dataSourceStatusSchema>;

const hostSchema = z
  .string()
  .trim()
  .min(1, "Host is required")
  .max(253)
  .refine((host) => !/[/,@?#\s]/u.test(host), "Host must be a bare host name or IP address")
  // One colon means `host:port`; IPv6 literals have at least two.
  .refine((host) => host.split(":").length !== 2, "Put the port in the port field, not the host");

const identifierSchema = z.string().trim().min(1).max(63);

export const connectionInput = z.object({
  accessMode: accessModeSchema.default("read_only"),
  database: identifierSchema,
  host: hostSchema,
  password: z.string().max(1000),
  port: z.number().int().min(1).max(65_535).default(5432),
  schemas: z.array(identifierSchema).min(1).max(20).default(["public"]),
  sslMode: sslModeSchema.default("verify-full"),
  username: identifierSchema,
});
export type ConnectionInput = z.infer<typeof connectionInput>;

export const createDataSourceInput = connectionInput.extend({
  name: z.string().trim().min(1, "Name is required").max(80),
});
export type CreateDataSourceInput = z.infer<typeof createDataSourceInput>;

/** Omitted fields keep their stored value; `password` is write-only (omit to keep it). */
export const updateDataSourceInput = z.object({
  accessMode: accessModeSchema.optional(),
  database: identifierSchema.optional(),
  host: hostSchema.optional(),
  id: z.uuid(),
  name: z.string().trim().min(1).max(80).optional(),
  password: z.string().max(1000).optional(),
  port: z.number().int().min(1).max(65_535).optional(),
  schemas: z.array(identifierSchema).min(1).max(20).optional(),
  sslMode: sslModeSchema.optional(),
  username: identifierSchema.optional(),
});
export type UpdateDataSourceInput = z.infer<typeof updateDataSourceInput>;

export const dataSourceIdInput = z.object({ id: z.uuid() });

/**
 * Test either a stored source (`{ id }` exactly) or unsaved connection details. The id branch is
 * strict so an id sent alongside edited connection fields can't silently test the stored config.
 */
export const testDataSourceInput = z.union([z.strictObject({ id: z.uuid() }), connectionInput]);
export type TestDataSourceInput = z.infer<typeof testDataSourceInput>;

export const importTablesInput = z.object({
  id: z.uuid(),
  tables: z
    .array(z.object({ schema: identifierSchema, table: identifierSchema }))
    .min(1)
    .max(200),
});
export type ImportTablesInput = z.infer<typeof importTablesInput>;

/** Client-safe projection: never carries the password or its ciphertext. */
/**
 * A data source as the workspace sees it. The connection fields (`host`, `port`, `database`,
 * `username`, `sslMode`) are filled for owners and admins only, and null for members (and for
 * the managed source, which has none).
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
       * Functions record writes need that the role can't run (`pg_advisory_xact_lock(integer,
       * integer)`, …): writes on a read-write source fail until they are granted.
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

export interface IntrospectedTable {
  approxRows: number | null;
  columns: IntrospectedColumn[];
  comment: string | null;
  /** Object id when this table is already imported. */
  importedObjectId: string | null;
  kind: "table" | "view" | "materialized_view" | "foreign_table" | "partitioned_table";
  name: string;
  primaryKey: string[] | null;
  privileges: { delete: boolean; insert: boolean; select: boolean; update: boolean };
  schema: string;
}
