import { z } from "zod";

import type { AttributeType } from "../crm/attribute-schema";
import { connectionInput, identifierSchema, postgresConnection } from "./postgres-connection";

/**
 * What dataembed may do to a connected database: read it, also change its rows, or also change
 * its schema (DDL). Each level includes the ones before it.
 */
export const ACCESS_MODES = ["read_only", "read_write", "schema_write"] as const;
export const accessModeSchema = z.enum(ACCESS_MODES);
export type AccessMode = z.infer<typeof accessModeSchema>;

export const DEFAULT_ACCESS_MODE = "read_write" satisfies AccessMode;

/** Whether a source's access lets dataembed create, edit and delete its rows. */
export const canWriteRows = (mode: AccessMode) => mode !== "read_only";

export const DATA_SOURCE_STATUSES = ["ok", "error"] as const;
export const dataSourceStatusSchema = z.enum(DATA_SOURCE_STATUSES);
export type DataSourceStatus = z.infer<typeof dataSourceStatusSchema>;

const schemasSchema = z
  .array(identifierSchema)
  .min(1)
  .max(20)
  .describe("Postgres schemas whose tables the workspace browses");

/**
 * A data source of the workspace: its id or its name, matched as names compare (case, width and
 * invisible characters aside; names are unique per workspace by that rule).
 */
const dataSourceRefSchema = z.string().trim().min(1).max(100).describe("Data source id or name");

/** Connection details to test before saving them, with the access and schemas they would have. */
export const testConnectionInput = z.object({
  accessMode: accessModeSchema
    .default(DEFAULT_ACCESS_MODE)
    .describe(
      "The access it would have: read_write (the default) also checks what record writes need, schema_write also whether the user may change the schema",
    ),
  connection: connectionInput,
  schemas: schemasSchema.default(["public"]),
});
export type TestConnectionInput = z.infer<typeof testConnectionInput>;

export const createDataSourceInput = testConnectionInput.extend({
  name: z.string().trim().min(1, "Name is required").max(80),
});
export type CreateDataSourceInput = z.infer<typeof createDataSourceInput>;

/**
 * What a connected source is called and which of its schemas the workspace browses. Omitted
 * fields keep their stored value. The connection and its access mode change with
 * `updateConnection`, which takes these too.
 */
export const updateDataSourceInput = z.object({
  dataSource: dataSourceRefSchema,
  name: z.string().trim().min(1).max(80).optional(),
  schemas: schemasSchema.optional(),
});
export type UpdateDataSourceInput = z.infer<typeof updateDataSourceInput>;

/**
 * A connected source's new connection, with its credentials (always required: the stored ones
 * are never sent to a host other than the one they were entered for), its access mode, and any of
 * `updateDataSourceInput`'s settings, saved with it in one go. The access mode lives here rather
 * than in `updateDataSourceInput`: raising it widens what dataembed may do to the database, so it
 * changes only as the credentials do. The new connection is tested, with those settings, before
 * anything is saved.
 */
export const updateConnectionInput = updateDataSourceInput.extend({
  accessMode: accessModeSchema
    .optional()
    .describe(
      "read_write lets dataembed create, edit and delete rows in this database; schema_write also lets it change the schema",
    ),
  connection: connectionInput,
});
export type UpdateConnectionInput = z.infer<typeof updateConnectionInput>;

export const dataSourceRefInput = z.object({ dataSource: dataSourceRefSchema });

/** A data source as the workspace sees it; never its credentials or their ciphertext. */
export const dataSourceSchema = z.object({
  accessMode: accessModeSchema,
  checkedAt: z.string().nullable(),
  /** Its settings (never a secret): for callers whose call may manage credentials, else null. */
  connection: postgresConnection.nullable(),
  createdAt: z.string(),
  id: z.string(),
  introspectedAt: z.string().nullable(),
  lastError: z.string().nullable(),
  name: z.string(),
  objectCount: z.number(),
  /**
   * The workspace's sample database (a schema of dataembed's sample server, rebuilt daily, its
   * connection managed by dataembed): when it was last rebuilt. Null for a database people
   * connected.
   */
  sample: z.object({ resetAt: z.string() }).nullable(),
  schemas: z.array(z.string()),
  /** Whether credentials are stored (sealed, never returned). */
  secretsSet: z.boolean(),
  status: dataSourceStatusSchema,
});
export type DataSource = z.infer<typeof dataSourceSchema>;

/**
 * What reading a source's tables again changed: `tables` that became objects, columns `added` as
 * attributes of objects it had, and columns flagged `missing` (gone from their table).
 */
export const dataSourceSyncSchema = z.object({
  added: z.number(),
  missing: z.number(),
  tables: z.number(),
});
export type DataSourceSync = z.infer<typeof dataSourceSyncSchema>;

/** Normalized connection failure — raw driver errors never reach the client. */
const connectionErrorKindSchema = z.enum([
  "auth",
  "tls",
  "unreachable",
  "timeout",
  "blocked_host",
  "database_not_found",
  "permission",
  "unknown",
]);
export type ConnectionErrorKind = z.infer<typeof connectionErrorKindSchema>;

/** Something a connection that works should still have fixed. */
const connectionWarningSchema = z.object({
  /**
   * `overprivileged`: the role is a superuser or bypasses row-level security, so a dedicated role
   * is safer. `no_schema_privilege`: schema_write was asked for, but the role can't create in the
   * source's schemas.
   */
  code: z.enum(["no_schema_privilege", "overprivileged"]),
  message: z.string(),
});
export type ConnectionWarning = z.infer<typeof connectionWarningSchema>;

export const testConnectionResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    /** The server only allows reads (a replica, or read-only by default). */
    readOnly: z.boolean(),
    /** The server and its version, as people read it ("PostgreSQL 16.4"). */
    server: z.string(),
    warnings: z.array(connectionWarningSchema),
  }),
  z.object({ kind: connectionErrorKindSchema, message: z.string(), ok: z.literal(false) }),
]);
export type TestConnectionResult = z.infer<typeof testConnectionResultSchema>;

export interface IntrospectedColumn {
  attributeType: AttributeType;
  isArray: boolean;
  isGenerated: boolean;
  isNullable: boolean;
  isPrimaryKey: boolean;
  name: string;
  /** Present when the column is (part of) a foreign key. */
  references: { schema: string; table: string; column: string } | null;
  /** The column's type as Postgres spells it (`int4`, `"public"."deal_stage"`). */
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
  kind: (typeof RELATION_KINDS)[number];
  name: string;
  primaryKey: string[] | null;
  privileges: { delete: boolean; insert: boolean; select: boolean; update: boolean };
  schema: string;
}
