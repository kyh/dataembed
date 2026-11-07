/**
 * Application schema: CRM metadata, the overlay, plugins, runs, AI settings, API keys and copilot
 * threads. Every table is keyed by `organization_id` (the workspace). References between workspace
 * tables are composite `(organization_id, <id>)` foreign keys, so a row can never point at another
 * workspace's row. Customer records are never stored here — they live in the data source's tables;
 * only app-only values (the overlay) do.
 */
import { AI_PROVIDERS } from "@repo/contract/ai/ai-schema";
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import { ATTRIBUTE_DRIFTS, ATTRIBUTE_STORAGES } from "@repo/contract/crm/attribute-schema";
import type { Actor, JsonObject, JsonValue, Provenance } from "@repo/contract/crm/value-schema";
import { CELL_STATUSES } from "@repo/contract/crm/value-schema";
import type { ViewConfig, ViewSaveTurn } from "@repo/contract/crm/view-schema";
import {
  ACCESS_MODES,
  DATA_SOURCE_STATUSES,
  RELATION_KINDS,
} from "@repo/contract/data-source/data-source-schema";
import { DATA_SOURCE_KIND_IDS } from "@repo/contract/data-source/kinds";
import type { LayoutChange, LayoutDoc } from "@repo/contract/layout/layout-schema";
import { OBJECT_ORIGINS } from "@repo/contract/object/object-schema";
import type { RunProgress } from "@repo/contract/plugin/plugin-schema";
import { RUN_EVENT_LEVELS, RUN_STATUSES } from "@repo/contract/plugin/plugin-schema";
import { LAYOUT_SURFACES } from "@repo/contract/plugin/slots";
import type { RecordChange } from "@repo/contract/record/record-schema";
import { RECORD_EVENT_KINDS } from "@repo/contract/record/record-schema";
import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { member, oauthConsent, organization, user } from "./drizzle-schema-auth";

const organizationId = () =>
  text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });

const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => sql`now()`)
    .notNull();

export const dataSourceKindEnum = pgEnum("data_source_kind", DATA_SOURCE_KIND_IDS);
export const accessModeEnum = pgEnum("access_mode", ACCESS_MODES);
export const dataSourceStatusEnum = pgEnum("data_source_status", DATA_SOURCE_STATUSES);
export const objectOriginEnum = pgEnum("object_origin", OBJECT_ORIGINS);
export const relationKindEnum = pgEnum("relation_kind", RELATION_KINDS);
export const attributeStorageEnum = pgEnum("attribute_storage", ATTRIBUTE_STORAGES);
export const attributeDriftEnum = pgEnum("attribute_drift", ATTRIBUTE_DRIFTS);
export const cellStatusEnum = pgEnum("cell_status", CELL_STATUSES);
export const recordEventKindEnum = pgEnum("record_event_kind", RECORD_EVENT_KINDS);
export const runStatusEnum = pgEnum("run_status", RUN_STATUSES);
export const runEventLevelEnum = pgEnum("run_event_level", RUN_EVENT_LEVELS);
export const aiProviderEnum = pgEnum("ai_provider", AI_PROVIDERS);
export const layoutSurfaceEnum = pgEnum("layout_surface", LAYOUT_SURFACES);

export const dataSource = pgTable.withRLS(
  "data_source",
  {
    accessMode: accessModeEnum("access_mode").default("read_only").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    /**
     * The kind's settings without `kind` (where it is and how to reach it, never a secret), parsed
     * by the kind's schema on every read (`connectionOfStored`).
     */
    connection: jsonb("connection").$type<JsonObject>().notNull(),
    createdAt: createdAt(),
    id: uuid("id").defaultRandom().primaryKey(),
    introspectedAt: timestamp("introspected_at", { withTimezone: true }),
    kind: dataSourceKindEnum("kind").notNull(),
    lastError: text("last_error"),
    name: text("name").notNull(),
    /**
     * The name as names compare (`nameKey`: case, width and invisible characters aside): one per
     * workspace, so a reference by name finds one source.
     */
    nameKey: text("name_key").notNull(),
    organizationId: organizationId(),
    schemas: text("schemas")
      .array()
      .default(sql`'{public}'::text[]`)
      .notNull(),
    /**
     * Bumped on every connection change (its settings or credentials); part of the
     * connection-pool cache key, so an edit never reuses a stale pool.
     */
    secretVersion: integer("secret_version").default(1).notNull(),
    /**
     * AES-256-GCM envelope of the JSON map of the kind's credentials (a password), bound to the
     * row (`dataSourceSecretAad`). Never projected to clients; null when the kind has none.
     */
    secrets: text("secrets"),
    status: dataSourceStatusEnum("status").default("ok").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("data_source_org_name_key_idx").on(table.organizationId, table.nameKey),
    uniqueIndex("data_source_org_id_idx").on(table.organizationId, table.id),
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
    dataSourceId: uuid("data_source_id").notNull(),
    description: text("description"),
    icon: text("icon").default("box").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    /** The attribute shown as the record's name. Single-column FK so deletion can null just it. */
    // oxlint-disable-next-line no-use-before-define -- object ↔ attribute is a deliberate cycle; drizzle calls this lazily
    labelAttributeId: uuid("label_attribute_id").references((): AnyPgColumn => attribute.id, {
      onDelete: "set null",
    }),
    labelPlural: text("label_plural").notNull(),
    labelSingular: text("label_singular").notNull(),
    /**
     * The plural label (the object's name) as names compare (`nameKey`: case and invisible
     * characters aside): one per workspace, so no two objects look alike in the sidebar.
     */
    nameKey: text("name_key").notNull(),
    organizationId: organizationId(),
    origin: objectOriginEnum("origin").notNull(),
    position: integer("position").default(0).notNull(),
    /** Key columns in order. Null ⇒ read-only, no record pages, no overlay. */
    primaryKey: text("primary_key").array(),
    relationKind: relationKindEnum("relation_kind").notNull(),
    slug: text("slug").notNull(),
    sourceSchema: text("source_schema").notNull(),
    sourceTable: text("source_table").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("object_org_slug_idx").on(table.organizationId, table.slug),
    uniqueIndex("object_org_name_idx").on(table.organizationId, table.nameKey),
    uniqueIndex("object_org_id_idx").on(table.organizationId, table.id),
    index("object_label_attribute_idx").on(table.labelAttributeId),
    foreignKey({
      columns: [table.organizationId, table.dataSourceId],
      foreignColumns: [dataSource.organizationId, dataSource.id],
      name: "object_data_source_fk",
    }).onDelete("cascade"),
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
    /** The label as names compare (`nameKey`): one per object, so no two fields look alike. */
    labelKey: text("label_key").notNull(),
    objectId: uuid("object_id").notNull(),
    organizationId: organizationId(),
    position: integer("position").default(0).notNull(),
    slug: text("slug").notNull(),
    /** For column storage, the column's type as its source's kind spells it. */
    sourceType: text("source_type"),
    storage: attributeStorageEnum("storage").notNull(),
    /** Core type (`text`, `select`, …) or a plugin type (`ai-enrich/ai`). */
    type: text("type").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("attribute_object_slug_idx").on(table.objectId, table.slug),
    uniqueIndex("attribute_object_label_idx").on(table.objectId, table.labelKey),
    uniqueIndex("attribute_object_column_idx")
      .on(table.objectId, table.columnName)
      .where(sql`${table.columnName} is not null`),
    uniqueIndex("attribute_org_id_idx").on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "attribute_object_fk",
    }).onDelete("cascade"),
  ],
);

/**
 * Orders record writes and comments (see `crm/bookkeeping.ts`): every write takes one `nextval` at
 * the point that proves its records (in its source transaction right before COMMIT, or in the
 * read-only transaction that looks its records up), and its overlay values and timeline events
 * carry it. CACHE 1 is required: values must rise in real time across sessions, which a
 * per-session cache breaks. Never raise it.
 */
export const recordWriteSeq = pgSequence("record_write_seq", { cache: 1 });

/** The overlay: app-only values (AI, plugin, attributes added to connected tables). */
export const recordValue = pgTable.withRLS(
  "record_value",
  {
    attributeId: uuid("attribute_id").notNull(),
    createdAt: createdAt(),
    error: text("error"),
    objectId: uuid("object_id").notNull(),
    organizationId: organizationId(),
    provenance: jsonb("provenance").$type<Provenance>(),
    recordId: text("record_id").notNull(),
    status: cellStatusEnum("status").notNull(),
    /**
     * The `seq` (`record_write_seq`) of the write that set `status` and `error`: they are only
     * written over a lower one. Never below `value_seq` (a write of a value sets its status too).
     */
    statusSeq: bigint("status_seq", { mode: "number" }).notNull(),
    updatedAt: updatedAt(),
    value: jsonb("value").$type<JsonValue>(),
    /**
     * The `seq` of the write that set `value` and `provenance` (which describes it): they are
     * only written over a lower one. 0 while no write set a value (a status-only write's row).
     */
    valueSeq: bigint("value_seq", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.attributeId, table.recordId] }),
    index("record_value_object_record_idx").on(table.objectId, table.recordId),
    index("record_value_org_idx").on(table.organizationId),
    foreignKey({
      columns: [table.organizationId, table.attributeId],
      foreignColumns: [attribute.organizationId, attribute.id],
      name: "record_value_attribute_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "record_value_object_fk",
    }).onDelete("cascade"),
  ],
);

export const recordEvent = pgTable.withRLS(
  "record_event",
  {
    actor: jsonb("actor").$type<Actor>().notNull(),
    /**
     * When the event is due to be announced to plugins (`record.created`, `record.updated`,
     * `record.deleted`), until every listener has settled: set by the booking that inserted it
     * (a lease for its own delivery after the COMMIT), cleared once delivered. Past it, the
     * recovery sweep delivers it again (`crm/announcements.ts`): announcements are at least once.
     * Null for an event nobody is told about.
     */
    announceAt: timestamp("announce_at", { withTimezone: true }),
    changes: jsonb("changes").$type<RecordChange[]>().default([]).notNull(),
    /**
     * The event ends the record's earlier incarnation: a delete's, or a create's that provably
     * made a new row. Its write cleared the cells below its `seq`, and a write with a lower `seq`
     * that books after it keeps no cells on the record (it proved an earlier record of the id).
     */
    clears: boolean("clears").notNull(),
    createdAt: createdAt(),
    id: uuid("id").defaultRandom().primaryKey(),
    kind: recordEventKindEnum("kind").notNull(),
    message: text("message"),
    objectId: uuid("object_id").notNull(),
    organizationId: organizationId(),
    recordId: text("record_id").notNull(),
    /**
     * Timeline order: the `seq` (`record_write_seq`) of the write or comment. Always set
     * explicitly: no column default, since drizzle-kit reads a `nextval` default as a serial
     * column and a second push then fails trying to drop a sequence that doesn't exist.
     */
    seq: bigint("seq", { mode: "number" }).notNull(),
    /**
     * Identifies the write (a comment is one) across its booking attempts: one event per write and
     * record, so a retry, or the recovery sweep, finds what an attempt it lost track of booked.
     */
    writeId: uuid("write_id").notNull(),
  },
  (table) => [
    index("record_event_record_seq_idx").on(
      table.organizationId,
      table.objectId,
      table.recordId,
      table.seq,
    ),
    index("record_event_org_seq_idx").on(table.organizationId, table.seq),
    uniqueIndex("record_event_write_idx").on(table.writeId, table.recordId),
    index("record_event_announce_idx")
      .on(table.organizationId, table.announceAt)
      .where(sql`${table.announceAt} is not null`),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "record_event_object_fk",
    }).onDelete("cascade"),
  ],
);

/**
 * A record write whose source change is about to commit, or committed, and whose bookkeeping
 * hasn't been booked yet (see `crm/bookkeeping.ts`). The source write inserts it, in a short
 * transaction of ours, right before its COMMIT; booking the write deletes it. One left behind
 * (the process died, booking ran out of time, the source COMMIT's outcome was unknown) is booked
 * or dropped by the recovery sweep (`crm/bookkeeping-recovery.ts`) once its lease has run out,
 * from the source transaction's outcome (`txid_status(source_xid)`).
 */
export const recordWriteIntent = pgTable.withRLS(
  "record_write_intent",
  {
    /**
     * Sweeps that tried it and couldn't settle it (not claims of it): how far its backoff has
     * grown. Never a reason to drop it: only an outcome learned (aborted) or unknowable is.
     */
    attempts: integer("attempts").default(0).notNull(),
    /**
     * The write ends its records' earlier incarnation (a delete, or a create that provably made a
     * new row), as its events will (`record_event.clears`): a later write booking before it lists
     * its changes from what the record holds once this one clears.
     */
    clears: boolean("clears").notNull(),
    createdAt: createdAt(),
    lastError: text("last_error"),
    /** When a sweep may claim it: its lease (inserted, claimed) or its backoff (a failed try). */
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull(),
    objectId: uuid("object_id").notNull(),
    organizationId: organizationId(),
    /** The write's bookkeeping plan without its `seq` (zod-validated when read). */
    plan: jsonb("plan").notNull(),
    /** The write's `seq` (`record_write_seq`), taken by the INSERT itself. */
    seq: bigint("seq", { mode: "number" }).notNull(),
    /** When the `seq` was taken: its events' `created_at`. */
    seqAt: timestamp("seq_at", { withTimezone: true }).notNull(),
    /**
     * The server the source transaction ran on and the history it was on: `sys:<system
     * identifier>` (else, when the role can't read it, the endpoint: `target:<host>:<port>/
     * <database>`, `target:managed`), then `/tl:<timeline>` when the role can read it (see
     * `datasource/postgres/outcome.ts`). A status read from another server, or after a failover
     * or a restore started another timeline, is never used.
     */
    sourceIdentity: text("source_identity").notNull(),
    /** `txid_current()` of the source transaction (epoch-qualified, as text). */
    sourceXid: bigint("source_xid", { mode: "string" }).notNull(),
    /** The write's id: its events carry it (`record_event.write_id`). */
    writeId: uuid("write_id").primaryKey(),
  },
  (table) => [
    index("record_write_intent_due_idx").on(table.organizationId, table.nextAttemptAt),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "record_write_intent_object_fk",
    }).onDelete("cascade"),
  ],
);

export const view = pgTable.withRLS(
  "view",
  {
    /** The shared parts and each view type's options (`config.options[type]`). */
    config: jsonb("config").$type<ViewConfig>().notNull(),
    createdAt: createdAt(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    objectId: uuid("object_id").notNull(),
    organizationId: organizationId(),
    /** A personal view's owner, who alone sees it; null: everyone in the workspace sees it. */
    ownerUserId: text("owner_user_id"),
    position: integer("position").default(0).notNull(),
    /** The newest numbered save stored: an older one of its draft, arriving later, stores nothing. */
    saveTurn: jsonb("save_turn").$type<ViewSaveTurn>(),
    /** "table", or a plugin's view type ("kanban/board"). Every insert names it. */
    type: text("type").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("view_object_idx").on(table.objectId),
    index("view_org_idx").on(table.organizationId),
    index("view_created_by_idx").on(table.createdBy),
    index("view_owner_idx").on(table.organizationId, table.ownerUserId),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "view_object_fk",
    }).onDelete("cascade"),
    // A member's personal views go with their membership.
    foreignKey({
      columns: [table.organizationId, table.ownerUserId],
      foreignColumns: [member.organizationId, member.userId],
      name: "view_owner_member_fk",
    }).onDelete("cascade"),
  ],
);

export const pluginInstallation = pgTable.withRLS(
  "plugin_installation",
  {
    createdAt: createdAt(),
    /**
     * Turned on or off by an admin; null until then: the plugin follows its tier (a `default`
     * plugin is on). Core plugins are always on and never get a value.
     */
    enabled: boolean("enabled"),
    organizationId: organizationId(),
    pluginId: text("plugin_id").notNull(),
    /** AES-256-GCM envelope of a JSON object of secret values. Write-only over the API. */
    secrets: text("secrets"),
    settings: jsonb("settings").$type<JsonObject>().default({}).notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.pluginId] })],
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

export const run = pgTable.withRLS(
  "run",
  {
    actionId: text("action_id").notNull(),
    /** Set by runs.cancel; the engine stops at the next step boundary. */
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    /** Steps that threw in a row; the engine fails the run at its limit and resets it on success. */
    consecutiveFailures: integer("consecutive_failures").default(0).notNull(),
    createdAt: createdAt(),
    error: text("error"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    id: uuid("id").defaultRandom().primaryKey(),
    input: jsonb("input").$type<JsonObject>().default({}).notNull(),
    jobId: text("job_id").notNull(),
    /**
     * The starter's idempotency key (`ctx.runs.start({ key })`): one run per plugin and key in a
     * workspace, so a redelivered event starts nothing twice.
     */
    key: text("key"),
    /** Identifies the engine invocation holding the lease; every write it makes checks it. */
    leaseToken: uuid("lease_token"),
    /** The engine holding the run owns it until this instant. */
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    /** Null for workspace-level runs (MATCH SIMPLE skips the FK check then). */
    objectId: uuid("object_id"),
    organizationId: organizationId(),
    pluginId: text("plugin_id").notNull(),
    progress: jsonb("progress")
      .$type<RunProgress>()
      .default({ done: 0, label: null, total: null })
      .notNull(),
    result: jsonb("result").$type<JsonValue>(),
    /**
     * The starter's scopes when it was a scoped credential (an API key or a connected app), which
     * the run acts with; null for a person, the copilot or core (every scope). A credential
     * without `records:write` can't write through a run it started.
     */
    scopes: text("scopes").array(),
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
    uniqueIndex("run_org_id_idx").on(table.organizationId, table.id),
    uniqueIndex("run_plugin_key_idx")
      .on(table.organizationId, table.pluginId, table.key)
      .where(sql`${table.key} is not null`),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "run_object_fk",
    }).onDelete("cascade"),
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
    runId: uuid("run_id").notNull(),
  },
  (table) => [
    index("run_event_run_idx").on(table.runId, table.createdAt),
    index("run_event_org_idx").on(table.organizationId),
    foreignKey({
      columns: [table.organizationId, table.runId],
      foreignColumns: [run.organizationId, run.id],
      name: "run_event_run_fk",
    }).onDelete("cascade"),
  ],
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
    /**
     * The creator's `member.id` when the key was made. No foreign key on purpose: once that
     * membership row is gone the creator left, and a re-invitation creates a new one, so the key
     * stays dead.
     */
    creatorMemberId: text("creator_member_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** sha256 of the full token, hex. The token itself is never stored. */
    hash: text("hash").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    /**
     * The connected app's grant an agent made this key through (`apiKeys.create` called with an
     * OAuth token): revoking the grant revokes this key too.
     */
    issuedByConsentId: text("issued_by_consent_id").references(() => oauthConsent.id, {
      onDelete: "set null",
    }),
    /**
     * The key an agent made this one with (`apiKeys.create` called with a key): revoking it
     * revokes this one too, and this one expires no later than it.
     */
    issuedByKeyId: uuid("issued_by_key_id").references((): AnyPgColumn => apiKey.id, {
      onDelete: "set null",
    }),
    /** The issuing credential's name when it was made ("Issued by"); null for keys people made. */
    issuedByName: text("issued_by_name"),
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
    index("api_key_created_by_idx").on(table.createdBy),
    index("api_key_issued_by_key_idx").on(table.issuedByKeyId),
    index("api_key_issued_by_consent_idx").on(table.issuedByConsentId),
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
    index("agent_thread_org_user_idx").on(table.organizationId, table.userId, table.updatedAt),
    index("agent_thread_user_idx").on(table.userId),
    uniqueIndex("agent_thread_eve_session_idx")
      .on(table.eveSessionId)
      .where(sql`${table.eveSessionId} is not null`),
  ],
);

/**
 * One layer of a page's layout (`@repo/contract/layout`): the everyone layer (`user_id` null) or
 * one member's (`user_id` set) of a surface, and for a record page its object. `doc` holds only
 * the layer's changes to the declared defaults; `revision` counts its saves, and a write names
 * the revision it read (a stale one is refused). A layout targets an object exactly when its
 * surface is `record`: the service and the inputs enforce it, there is no CHECK.
 */
export const layout = pgTable.withRLS(
  "layout",
  {
    createdAt: createdAt(),
    doc: jsonb("doc").$type<LayoutDoc>().notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    /** The record page's object; null for the shell and home. */
    objectId: uuid("object_id"),
    organizationId: organizationId(),
    revision: integer("revision").notNull(),
    surface: layoutSurfaceEnum("surface").notNull(),
    updatedAt: updatedAt(),
    /** The member whose layer it is; null for the everyone layer. */
    userId: text("user_id"),
  },
  (table) => [
    // One layer per target: NULLS NOT DISTINCT makes the null object (shell, home) and the null
    // user (everyone) count as values, so each target has one everyone row (PostgreSQL 15+).
    unique("layout_target_key")
      .on(table.organizationId, table.surface, table.objectId, table.userId)
      .nullsNotDistinct(),
    uniqueIndex("layout_org_id_idx").on(table.organizationId, table.id),
    index("layout_object_idx").on(table.organizationId, table.objectId),
    index("layout_member_idx").on(table.organizationId, table.userId),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "layout_object_fk",
    }).onDelete("cascade"),
    // Removing the member (or their leaving) deletes their layers. It references the hand-added
    // `member_org_user_uidx` (drizzle-schema-auth.ts): keep that index.
    foreignKey({
      columns: [table.organizationId, table.userId],
      foreignColumns: [member.organizationId, member.userId],
      name: "layout_member_fk",
    }).onDelete("cascade"),
  ],
);

/**
 * A layer's saved versions: the document after each save, what the save did and who did it. The
 * last `LAYOUT_HISTORY_KEPT` per layer are kept; a restore writes an old one as a new version.
 */
export const layoutRevision = pgTable.withRLS(
  "layout_revision",
  {
    actor: jsonb("actor").$type<Actor>().notNull(),
    change: jsonb("change").$type<LayoutChange>().notNull(),
    createdAt: createdAt(),
    doc: jsonb("doc").$type<LayoutDoc>().notNull(),
    layoutId: uuid("layout_id").notNull(),
    organizationId: organizationId(),
    revision: integer("revision").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.layoutId, table.revision] }),
    index("layout_revision_org_idx").on(table.organizationId),
    foreignKey({
      columns: [table.organizationId, table.layoutId],
      foreignColumns: [layout.organizationId, layout.id],
      name: "layout_revision_layout_fk",
    }).onDelete("cascade"),
  ],
);
