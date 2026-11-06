import { z } from "zod";

import type { AttributeType } from "../crm/attribute-schema";
import type { DataSourceConnection, DataSourceKindId } from "./kinds";
import { connectionInput } from "./kinds";
import { identifierSchema } from "./kinds/postgres";

export const ACCESS_MODES = ["read_only", "read_write"] as const;
const accessModeSchema = z.enum(ACCESS_MODES);
export type AccessMode = z.infer<typeof accessModeSchema>;

export const DATA_SOURCE_STATUSES = ["ok", "error"] as const;
export type DataSourceStatus = (typeof DATA_SOURCE_STATUSES)[number];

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

/** Connection details to test before saving them, with the access they would have. */
export const testConnectionInput = z.object({
  accessMode: accessModeSchema
    .default("read_only")
    .describe("The access it would have: read_write also checks what record writes need"),
  connection: connectionInput,
});
export type TestConnectionInput = z.infer<typeof testConnectionInput>;

export const createDataSourceInput = testConnectionInput.extend({
  name: z.string().trim().min(1, "Name is required").max(80),
  schemas: schemasSchema.default(["public"]),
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
 * A connected source's new connection, with its credentials (always required: the stored ones
 * are never sent to a host other than the one they were entered for), and any of
 * `updateDataSourceInput`'s settings, saved with it in one go. The new connection is tested, with
 * those settings, before anything is saved.
 */
export const updateConnectionInput = updateDataSourceInput.extend({ connection: connectionInput });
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

/** A data source as the workspace sees it; never its credentials or their ciphertext. */
export interface DataSource {
  accessMode: AccessMode;
  checkedAt: string | null;
  /** The kind's settings (never a secret): for callers whose call may manage credentials, else null. */
  connection: DataSourceConnection | null;
  createdAt: string;
  id: string;
  introspectedAt: string | null;
  kind: DataSourceKindId;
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
  schemas: string[];
  /** Whether credentials are stored (sealed, never returned). */
  secretsSet: boolean;
  status: DataSourceStatus;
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

/** Something a connection that works should still have fixed. */
export type ConnectionWarning =
  /** Functions record writes (or, read-only, proves) need that the role can't run. */
  | { code: "missing_functions"; functions: string[]; message: string }
  /** The role is a superuser or bypasses row-level security: a dedicated role is safer. */
  | { code: "overprivileged"; message: string };

export type TestConnectionResult =
  | {
      ok: true;
      /** The server only allows reads (a replica, or read-only by default). */
      readOnly: boolean;
      /** The server and its version, as people read it ("PostgreSQL 16.4"). */
      server: string;
      warnings: ConnectionWarning[];
    }
  | { kind: ConnectionErrorKind; message: string; ok: false };

export interface IntrospectedColumn {
  attributeType: AttributeType;
  isArray: boolean;
  isGenerated: boolean;
  isNullable: boolean;
  isPrimaryKey: boolean;
  name: string;
  /** Present when the column is (part of) a foreign key. */
  references: { schema: string; table: string; column: string } | null;
  /** The column's type as its source's kind spells it (`int4`, `"public"."deal_stage"`). */
  sourceType: string;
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
