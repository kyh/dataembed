import { z } from "zod";

import { sourceBridgeSchema } from "../bridge/bridge-schema.ts";
import type { FieldType } from "../field/field-schema.ts";
import { iconNameSchema } from "../icon.ts";
import type { KeyColumns } from "../object/object-schema.ts";
import {
  connectionInput,
  identifierSchema,
  postgresConnection,
  postgresCredentials,
} from "./postgres-connection.ts";

/**
 * Each level includes the ones before it. None reaches the schema: dataembed queries and writes
 * rows, and never runs DDL on a data source.
 */
export const ACCESS_MODES = ["read_only", "read_write"] as const;
export const accessModeSchema = z.enum(ACCESS_MODES);

export type AccessMode = z.infer<typeof accessModeSchema>;

export const DEFAULT_ACCESS_MODE = "read_write" satisfies AccessMode;

export const ACCESS_MODE_LABELS: Record<AccessMode, string> = {
  read_only: "Read-only",
  read_write: "Read and write",
};

export const canWriteRows = (mode: AccessMode) => mode !== "read_only";

/** Raw driver errors never reach the client. */
export const CONNECTION_ERROR_KINDS = [
  "auth",
  "tls",
  "unreachable",
  "timeout",
  "blocked_host",
  "database_not_found",
  "permission",
  "unknown",
  "bridge_offline",
  "needs_password",
] as const;

const connectionErrorKindSchema = z.enum(CONNECTION_ERROR_KINDS);

export type ConnectionErrorKind = z.infer<typeof connectionErrorKindSchema>;

/** The worst cause first: each failure has its one fix. */
export const sourceHealthSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("ok") }),
  z.object({ since: z.string(), state: z.literal("syncing") }),
  z.object({ at: z.string(), message: z.string(), state: z.literal("sync_failed") }),
  z.object({
    at: z.string(),
    kind: connectionErrorKindSchema,
    message: z.string(),
    state: z.literal("connection_failed"),
  }),
  z.object({ state: z.literal("credentials_unreadable") }),
  z.object({ message: z.string(), state: z.literal("bridge_offline") }),
]);

export type SourceHealth = z.infer<typeof sourceHealthSchema>;

const schemasSchema = z
  .array(identifierSchema)
  .min(1)
  .max(20)
  .describe("Postgres schemas whose tables the workspace browses");

const dataSourceRefSchema = z.string().trim().min(1).max(100).describe("Data source id or name");

const bridgeChoice = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .nullable()
  .describe(
    "A local database's computer, its bridge (bridges_list): host and port as that computer reaches them; a password given is sent to that computer and kept there alone, empty uses the one kept there (or none); null: in the cloud",
  );

export const testConnectionInput = z.object({
  accessMode: accessModeSchema
    .default(DEFAULT_ACCESS_MODE)
    .describe(
      "The access it would have: read_write (the default) also checks what record writes need",
    ),
  bridge: bridgeChoice.default(null),
  connection: connectionInput,
  schemas: schemasSchema.default(["public"]),
});

export type TestConnectionInput = z.infer<typeof testConnectionInput>;

export const connectDataSourceInput = testConnectionInput.extend({
  name: z
    .string()
    .trim()
    .min(1, "Name is required")
    .max(80)
    .describe("What the workspace calls the data source, e.g. Production"),
});

export type ConnectDataSourceInput = z.infer<typeof connectDataSourceInput>;

export const updateDataSourceInput = z.object({
  dataSource: dataSourceRefSchema,
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .optional()
    .describe("A new name for the data source; omit to keep it"),
  schemas: schemasSchema.optional(),
});

export type UpdateDataSourceInput = z.infer<typeof updateDataSourceInput>;

/**
 * Credentials are always required: stored ones are never sent to a host other than the one they
 * were entered for. The access mode changes only here, with the credentials, since raising it
 * widens what dataembed may do to the database.
 */
export const updateConnectionInput = updateDataSourceInput.extend({
  accessMode: accessModeSchema
    .optional()
    .describe(
      "read_write lets dataembed create, edit and delete rows in this database; read_only lets it only read",
    ),
  bridge: bridgeChoice.default(null),
  connection: connectionInput.describe(
    "The connection to use from now on, password included even when it is unchanged",
  ),
});

export type UpdateConnectionInput = z.infer<typeof updateConnectionInput>;

export const dataSourceRefInput = z.object({ dataSource: dataSourceRefSchema });

export const setPasswordInput = dataSourceRefInput.extend({
  password: postgresCredentials.shape.password.min(1, "Enter the password"),
});

/** Never its credentials or their ciphertext. */
export const dataSourceSchema = z.object({
  accessMode: accessModeSchema,
  /** The bridge it connects through, or null for a direct connection. */
  bridge: sourceBridgeSchema.nullable(),
  checkedAt: z.string(),
  /**
   * For callers whose call may manage credentials, on a source people connected; else null, and
   * always for a demo, whose connection is dataembed's.
   */
  connection: postgresConnection.nullable(),
  createdAt: z.string(),
  health: sourceHealthSchema,
  id: z.string(),
  /** When the last sync that committed started. */
  introspectedAt: z.string().nullable(),
  name: z.string(),
  objectCount: z.number(),
  demo: z.object({ builtAt: z.string() }).nullable(),
  schemas: z.array(z.string()),
  secretsSet: z.boolean(),
});

export type DataSource = z.infer<typeof dataSourceSchema>;

export const dataSourceSyncSchema = z.object({
  added: z.number(),
  /** Fields this sync found gone from their table; one already flagged isn't counted again. */
  missing: z.number(),
  tables: z.number(),
});

export type DataSourceSync = z.infer<typeof dataSourceSyncSchema>;

const connectionWarningSchema = z.object({
  code: z.enum(["overprivileged", "read_only_server"]),
  message: z.string(),
});

export type ConnectionWarning = z.infer<typeof connectionWarningSchema>;

export const testConnectionResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    server: z.string(),
    warnings: z.array(connectionWarningSchema),
  }),
  z.object({ kind: connectionErrorKindSchema, message: z.string(), ok: z.literal(false) }),
]);

export type TestConnectionResult = z.infer<typeof testConnectionResultSchema>;

const connectionFailure = z.object({
  data: z.object({ kind: connectionErrorKindSchema }),
  message: z.string(),
});

/**
 * A connect or connection save refused because the connection failed, as a test would answer it;
 * null for any other error.
 */
export const connectionFailureOf = (cause: unknown) => {
  const parsed = connectionFailure.safeParse(cause);

  return (
    parsed.success ? { kind: parsed.data.data.kind, message: parsed.data.message, ok: false } : null
  ) satisfies TestConnectionResult | null;
};

export interface IntrospectedColumn {
  fieldType: FieldType;
  isArray: boolean;
  isGenerated: boolean;
  name: string;
  nullable: boolean;
  references: { schema: string; table: string; column: string } | null;
  sourceType: string;
}

/** `pg_class.relkind`. */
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
  keyColumns: KeyColumns | null;
  kind: (typeof RELATION_KINDS)[number];
  name: string;
  privileges: { delete: boolean; insert: boolean; select: boolean; update: boolean };
  schema: string;
}

/** A data source's tables as SQL names them: what a query is completed from. */
export const sourceTablesSchema = z.object({
  /** The schema an unqualified table name is read from. */
  defaultSchema: z.string(),
  tables: z.array(z.object({ columns: z.array(z.string()), name: z.string(), schema: z.string() })),
});

export type SourceTables = z.infer<typeof sourceTablesSchema>;

export const demoSummarySchema = z.object({
  description: z.string(),
  icon: iconNameSchema,
  id: z.string().describe("Its id, for data_sources_connect_demo"),
  title: z.string(),
});

export type DemoSummary = z.infer<typeof demoSummarySchema>;

export const connectDemoInput = z.object({
  demo: z.string().trim().min(1).max(100).describe("The demo's id, as data_sources_list lists it"),
});
