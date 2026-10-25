/**
 * Application schema: CRM metadata, the overlay, plugins, runs, AI settings, API keys and copilot
 * threads. Every table is keyed by `organization_id` (the workspace). Customer records are never
 * stored here — they live in the data source's tables; only app-only values (the overlay) do.
 */
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import type { Actor, JsonObject, JsonValue, Provenance } from "@repo/contract/crm/value-schema";
import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { organization, user } from "./drizzle-schema-auth";

const organizationId = () =>
  text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });

const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();

export const dataSourceKindEnum = pgEnum("data_source_kind", ["managed", "postgres"]);
export const sslModeEnum = pgEnum("ssl_mode", ["verify-full", "require", "disable"]);
export const accessModeEnum = pgEnum("access_mode", ["read_only", "read_write"]);
export const dataSourceStatusEnum = pgEnum("data_source_status", ["ok", "error"]);
export const objectOriginEnum = pgEnum("object_origin", ["managed", "introspected"]);
export const attributeStorageEnum = pgEnum("attribute_storage", ["column", "overlay"]);
export const attributeDriftEnum = pgEnum("attribute_drift", ["ok", "missing"]);
export const cellStatusEnum = pgEnum("cell_status", [
  "idle",
  "queued",
  "running",
  "done",
  "failed",
]);
export const recordEventKindEnum = pgEnum("record_event_kind", [
  "created",
  "updated",
  "deleted",
  "enriched",
  "comment",
]);
export const runStatusEnum = pgEnum("run_status", [
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
]);
export const runEventLevelEnum = pgEnum("run_event_level", ["info", "warn", "error"]);
export const aiProviderEnum = pgEnum("ai_provider", ["gateway", "anthropic", "openai"]);

export const dataSource = pgTable.withRLS(
  "data_source",
  {
    accessMode: accessModeEnum("access_mode").default("read_only").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    createdAt: createdAt(),
    database: text("database"),
    host: text("host"),
    id: uuid("id").defaultRandom().primaryKey(),
    introspectedAt: timestamp("introspected_at", { withTimezone: true }),
    kind: dataSourceKindEnum("kind").notNull(),
    lastError: text("last_error"),
    /** `ws_<id>` schema in our own database, for `kind = managed`. */
    managedSchema: text("managed_schema"),
    name: text("name").notNull(),
    organizationId: organizationId(),
    port: integer("port"),
    schemas: text("schemas")
      .array()
      .default(sql`'{public}'::text[]`)
      .notNull(),
    /** AES-256-GCM envelope of the password. Never projected to clients. */
    secret: text("secret"),
    /** Bumped on every credential change; part of the connection-pool cache key. */
    secretVersion: integer("secret_version").default(1).notNull(),
    sslMode: sslModeEnum("ssl_mode").default("verify-full").notNull(),
    status: dataSourceStatusEnum("status").default("ok").notNull(),
    updatedAt: updatedAt(),
    username: text("username"),
  },
  (table) => [
    uniqueIndex("data_source_org_name_idx").on(table.organizationId, table.name),
    // One managed source per workspace.
    uniqueIndex("data_source_org_managed_idx")
      .on(table.organizationId)
      .where(sql`${table.kind} = 'managed'`),
  ],
);

export const crmObject = pgTable.withRLS(
  "object",
  {
    approxRows: bigint("approx_rows", { mode: "number" }),
    canDelete: boolean("can_delete").default(false).notNull(),
    canInsert: boolean("can_insert").default(false).notNull(),
    canUpdate: boolean("can_update").default(false).notNull(),
    color: text("color"),
    createdAt: createdAt(),
    dataSourceId: uuid("data_source_id")
      .notNull()
      .references(() => dataSource.id, { onDelete: "cascade" }),
    description: text("description"),
    icon: text("icon").default("box").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    /** No FK: attribute → object → attribute would cycle. Cleared when the attribute is deleted. */
    labelAttributeId: uuid("label_attribute_id"),
    labelPlural: text("label_plural").notNull(),
    labelSingular: text("label_singular").notNull(),
    organizationId: organizationId(),
    origin: objectOriginEnum("origin").notNull(),
    position: integer("position").default(0).notNull(),
    /** Key columns in order. Null ⇒ read-only, no record pages, no overlay. */
    primaryKey: text("primary_key").array(),
    slug: text("slug").notNull(),
    sourceSchema: text("source_schema").notNull(),
    sourceTable: text("source_table").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("object_org_slug_idx").on(table.organizationId, table.slug),
    uniqueIndex("object_source_table_idx").on(
      table.dataSourceId,
      table.sourceSchema,
      table.sourceTable,
    ),
  ],
);

export const attribute = pgTable.withRLS(
  "attribute",
  {
    columnName: text("column_name"),
    config: jsonb("config").$type<AttributeConfig>().default({}).notNull(),
    createdAt: createdAt(),
    description: text("description"),
    drift: attributeDriftEnum("drift").default("ok").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    isArray: boolean("is_array").default(false).notNull(),
    isHidden: boolean("is_hidden").default(false).notNull(),
    isNullable: boolean("is_nullable").default(true).notNull(),
    isPrimaryKey: boolean("is_primary_key").default(false).notNull(),
    isReadOnly: boolean("is_read_only").default(false).notNull(),
    /** Managed bookkeeping columns (id, created_at, updated_at): not deletable. */
    isSystem: boolean("is_system").default(false).notNull(),
    label: text("label").notNull(),
    objectId: uuid("object_id")
      .notNull()
      .references(() => crmObject.id, { onDelete: "cascade" }),
    organizationId: organizationId(),
    pgType: text("pg_type"),
    position: integer("position").default(0).notNull(),
    slug: text("slug").notNull(),
    storage: attributeStorageEnum("storage").notNull(),
    /** Core type (`text`, `select`, …) or a plugin type (`ai-enrich/ai`). */
    type: text("type").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("attribute_object_slug_idx").on(table.objectId, table.slug),
    uniqueIndex("attribute_object_column_idx")
      .on(table.objectId, table.columnName)
      .where(sql`${table.columnName} is not null`),
    index("attribute_org_idx").on(table.organizationId),
  ],
);

/** The overlay: app-only values (AI, plugin, attributes added to connected tables). */
export const recordValue = pgTable.withRLS(
  "record_value",
  {
    attributeId: uuid("attribute_id")
      .notNull()
      .references(() => attribute.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    error: text("error"),
    objectId: uuid("object_id")
      .notNull()
      .references(() => crmObject.id, { onDelete: "cascade" }),
    organizationId: organizationId(),
    provenance: jsonb("provenance").$type<Provenance>(),
    recordId: text("record_id").notNull(),
    status: cellStatusEnum("status").default("done").notNull(),
    updatedAt: updatedAt(),
    value: jsonb("value").$type<JsonValue>(),
  },
  (table) => [
    primaryKey({ columns: [table.attributeId, table.recordId] }),
    index("record_value_object_record_idx").on(table.objectId, table.recordId),
  ],
);

export interface RecordEventChange {
  after: JsonValue;
  attributeId: string;
  before: JsonValue;
}

export const recordEvent = pgTable.withRLS(
  "record_event",
  {
    actor: jsonb("actor").$type<Actor>().notNull(),
    changes: jsonb("changes").$type<RecordEventChange[]>().default([]).notNull(),
    createdAt: createdAt(),
    id: uuid("id").defaultRandom().primaryKey(),
    kind: recordEventKindEnum("kind").notNull(),
    message: text("message"),
    objectId: uuid("object_id")
      .notNull()
      .references(() => crmObject.id, { onDelete: "cascade" }),
    organizationId: organizationId(),
    recordId: text("record_id").notNull(),
  },
  (table) => [
    index("record_event_record_idx").on(table.objectId, table.recordId, table.createdAt),
    index("record_event_org_created_idx").on(table.organizationId, table.createdAt),
  ],
);

export const view = pgTable.withRLS(
  "view",
  {
    config: jsonb("config").$type<ViewConfig>().notNull(),
    createdAt: createdAt(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    objectId: uuid("object_id")
      .notNull()
      .references(() => crmObject.id, { onDelete: "cascade" }),
    organizationId: organizationId(),
    position: integer("position").default(0).notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [index("view_object_idx").on(table.objectId)],
);

export const pluginInstallation = pgTable.withRLS(
  "plugin_installation",
  {
    createdAt: createdAt(),
    enabled: boolean("enabled").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: organizationId(),
    pluginId: text("plugin_id").notNull(),
    /** AES-256-GCM envelope of a JSON object of secret values. Write-only over the API. */
    secrets: text("secrets"),
    settings: jsonb("settings").$type<JsonObject>().default({}).notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("plugin_installation_org_plugin_idx").on(table.organizationId, table.pluginId),
  ],
);

export const pluginKv = pgTable.withRLS(
  "plugin_kv",
  {
    key: text("key").notNull(),
    organizationId: organizationId(),
    pluginId: text("plugin_id").notNull(),
    updatedAt: updatedAt(),
    value: jsonb("value").$type<JsonValue>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.pluginId, table.key] })],
);

export interface RunProgressState {
  done: number;
  label: string | null;
  total: number | null;
}

export const run = pgTable.withRLS(
  "run",
  {
    actionId: text("action_id").notNull(),
    /** Set by runs.cancel; the engine stops at the next step boundary. */
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    createdAt: createdAt(),
    error: text("error"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    id: uuid("id").defaultRandom().primaryKey(),
    input: jsonb("input").$type<JsonObject>().default({}).notNull(),
    jobId: text("job_id").notNull(),
    /** The engine holding the run owns it until this instant. */
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    objectId: uuid("object_id").references(() => crmObject.id, { onDelete: "cascade" }),
    organizationId: organizationId(),
    pluginId: text("plugin_id").notNull(),
    progress: jsonb("progress")
      .$type<RunProgressState>()
      .default({ done: 0, label: null, total: null })
      .notNull(),
    result: jsonb("result").$type<JsonValue>(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    startedBy: jsonb("started_by").$type<Actor>().notNull(),
    /** The job's resumable cursor between steps. */
    state: jsonb("state").$type<JsonValue>(),
    status: runStatusEnum("status").default("queued").notNull(),
    title: text("title").notNull(),
  },
  (table) => [
    index("run_org_created_idx").on(table.organizationId, table.createdAt),
    index("run_object_idx").on(table.objectId),
    index("run_active_idx")
      .on(table.status, table.leaseUntil)
      .where(sql`${table.status} in ('queued', 'running')`),
  ],
);

export const runEvent = pgTable.withRLS(
  "run_event",
  {
    createdAt: createdAt(),
    id: uuid("id").defaultRandom().primaryKey(),
    level: runEventLevelEnum("level").default("info").notNull(),
    message: text("message").notNull(),
    organizationId: organizationId(),
    runId: uuid("run_id")
      .notNull()
      .references(() => run.id, { onDelete: "cascade" }),
  },
  (table) => [index("run_event_run_idx").on(table.runId, table.createdAt)],
);

export const aiSettings = pgTable.withRLS("ai_settings", {
  model: text("model").notNull(),
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  provider: aiProviderEnum("provider").default("gateway").notNull(),
  /** AES-256-GCM envelope of the BYO provider key. */
  secret: text("secret"),
  updatedAt: updatedAt(),
});

export const apiKey = pgTable.withRLS(
  "api_key",
  {
    createdAt: createdAt(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** sha256 of the full token, hex. The token itself is never stored. */
    hash: text("hash").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    name: text("name").notNull(),
    organizationId: organizationId(),
    prefix: text("prefix").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    uniqueIndex("api_key_hash_idx").on(table.hash),
    index("api_key_org_idx").on(table.organizationId),
  ],
);

export const agentThread = pgTable.withRLS(
  "agent_thread",
  {
    createdAt: createdAt(),
    eveSessionId: text("eve_session_id"),
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: organizationId(),
    title: text("title").notNull(),
    updatedAt: updatedAt(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("agent_thread_user_idx").on(table.organizationId, table.userId, table.updatedAt),
    uniqueIndex("agent_thread_eve_session_idx")
      .on(table.eveSessionId)
      .where(sql`${table.eveSessionId} is not null`),
  ],
);
