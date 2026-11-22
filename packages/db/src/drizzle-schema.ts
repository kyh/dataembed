import { SCOPES } from "@repo/contract/access";
import type { ActivityPayload } from "@repo/contract/activity/activity-schema";
import { ACTIVITY_KINDS, CLEARED_ACTIVITY_KINDS } from "@repo/contract/activity/activity-schema";
import {
  AGENT_SESSION_ENDINGS,
  AGENT_SESSION_KINDS,
  AGENT_SESSION_STATUSES,
} from "@repo/contract/agent/agent-schema";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
import { AI_FEATURES, ONE_SHOT_AI_FEATURES } from "@repo/contract/ai/ai-schema";
import type {
  AutomationClaim,
  QueuedChange,
  StoredTrigger,
} from "@repo/contract/automation/automation-schema";
import { FRAME_KINDS } from "@repo/contract/bridge/bridge-frames";
import {
  APPROVAL_REQUESTER_KINDS,
  STORED_APPROVAL_STATUSES,
} from "@repo/contract/approval/approval-schema";
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import { ATTRIBUTE_DRIFTS } from "@repo/contract/crm/attribute-schema";
import type { Actor, JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import {
  ACCESS_MODES,
  CONNECTION_ERROR_KINDS,
  DEFAULT_ACCESS_MODE,
  RELATION_KINDS,
} from "@repo/contract/data-source/data-source-schema";
import {
  STORED_TABLE_COPY_STATES,
  TABLE_COPY_MODES,
} from "@repo/contract/data-source/table-copy-schema";
import type { LayerFields } from "@repo/contract/layer/layer-schema";
import { LAYER_TARGET_KINDS } from "@repo/contract/layer/layer-schema";
import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  bigint,
  boolean,
  bytea,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { apikey, member, oauthConsent, organization, user } from "./drizzle-schema-auth";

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

export const accessModeEnum = pgEnum("access_mode", ACCESS_MODES);
export const connectionErrorKindEnum = pgEnum("connection_error_kind", CONNECTION_ERROR_KINDS);
export const relationKindEnum = pgEnum("relation_kind", RELATION_KINDS);
export const tableCopyModeEnum = pgEnum("table_copy_mode", TABLE_COPY_MODES);
export const tableCopyStateEnum = pgEnum("table_copy_state", STORED_TABLE_COPY_STATES);
export const attributeDriftEnum = pgEnum("attribute_drift", ATTRIBUTE_DRIFTS);
export const activityKindEnum = pgEnum("activity_kind", ACTIVITY_KINDS);
export const layerTargetEnum = pgEnum("layer_target", LAYER_TARGET_KINDS);
export const agentSessionKindEnum = pgEnum("agent_session_kind", AGENT_SESSION_KINDS);
export const aiFeatureEnum = pgEnum("ai_feature", AI_FEATURES);
export const agentSessionStatusEnum = pgEnum("agent_session_status", AGENT_SESSION_STATUSES);
export const agentSessionEndingEnum = pgEnum("agent_session_ending", AGENT_SESSION_ENDINGS);
export const approvalStatusEnum = pgEnum("approval_status", STORED_APPROVAL_STATUSES);

export const approvalRequesterKindEnum = pgEnum(
  "approval_requester_kind",
  APPROVAL_REQUESTER_KINDS,
);

export const accessScopeEnum = pgEnum("access_scope", SCOPES);
export const bridgeFrameKindEnum = pgEnum("bridge_frame_kind", FRAME_KINDS);
const FRAME_DIRECTIONS = ["to_bridge", "to_server"] as const;
export const bridgeFrameDirectionEnum = pgEnum("bridge_frame_direction", FRAME_DIRECTIONS);

/**
 * A computer that relays data sources' Postgres connections (`bridge/bridges.ts`). One state at a
 * time (`bridge_phase_check`): pairing (a one-use code's hash), paired (its credential's hash) or
 * revoked. It acts for the member who made it, and only while that membership stands.
 */
export const bridge = pgTable.withRLS(
  "bridge",
  {
    createdAt: createdAt(),
    id: uuid("id").defaultRandom().primaryKey(),
    /** When it last asked for frames. */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    /** Until when its last poll counts it online; a bridge that stops ends it then. */
    onlineUntil: timestamp("online_until", { withTimezone: true }),
    organizationId: organizationId(),
    /** When it last polled in a protocol this server no longer speaks; a poll in today's clears it. */
    outdatedAt: timestamp("outdated_at", { withTimezone: true }),
    /** No FK on purpose, as `api_key_issuer.creator_member_id`: a rejoined member gets a new id. */
    ownerMemberId: text("owner_member_id").notNull(),
    pairedAt: timestamp("paired_at", { withTimezone: true }),
    pairingCodeHash: text("pairing_code_hash"),
    pairingExpiresAt: timestamp("pairing_expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    targetHost: text("target_host").notNull(),
    targetPort: integer("target_port").notNull(),
    tokenHash: text("token_hash"),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("bridge_org_id_idx").on(table.organizationId, table.id),
    uniqueIndex("bridge_org_name_key_idx").on(table.organizationId, table.nameKey),
    uniqueIndex("bridge_token_hash_idx").on(table.tokenHash),
    uniqueIndex("bridge_pairing_code_hash_idx").on(table.pairingCodeHash),
    check(
      "bridge_phase_check",
      sql`(${table.pairingCodeHash} is not null and ${table.pairingExpiresAt} is not null and ${table.tokenHash} is null and ${table.revokedAt} is null) or (${table.pairingCodeHash} is null and ${table.pairingExpiresAt} is null and ${table.tokenHash} is not null and ${table.pairedAt} is not null and ${table.revokedAt} is null) or (${table.pairingCodeHash} is null and ${table.pairingExpiresAt} is null and ${table.tokenHash} is null and ${table.revokedAt} is not null)`,
    ),
    check("bridge_target_port_check", sql`${table.targetPort} between 1 and 65535`),
  ],
);

/**
 * Bytes on their way through a bridge: deleted by the read that takes them, an untaken one pruned
 * (`relay.ts`), so never a store of what they carry. Not UNLOGGED: drizzle-kit can't declare it.
 */
export const bridgeFrame = pgTable.withRLS(
  "bridge_frame",
  {
    bridgeId: uuid("bridge_id").notNull(),
    createdAt: createdAt(),
    direction: bridgeFrameDirectionEnum("direction").notNull(),
    kind: bridgeFrameKindEnum("kind").notNull(),
    organizationId: organizationId(),
    payload: bytea("payload").notNull(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    tunnelId: uuid("tunnel_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.bridgeId, table.tunnelId, table.direction, table.seq] }),
    index("bridge_frame_created_at_idx").on(table.createdAt),
    foreignKey({
      columns: [table.organizationId, table.bridgeId],
      foreignColumns: [bridge.organizationId, bridge.id],
      name: "bridge_frame_bridge_fk",
    }).onDelete("cascade"),
  ],
);

export const dataSource = pgTable.withRLS(
  "data_source",
  {
    accessMode: accessModeEnum("access_mode").default(DEFAULT_ACCESS_MODE).notNull(),
    /** The bridge it connects through; null connects directly. */
    bridgeId: uuid("bridge_id"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).defaultNow().notNull(),
    /** Never a secret; parsed on every read (`connectionOfStored`). */
    connection: jsonb("connection").$type<JsonObject>().notNull(),
    /** Why the last connection check failed, client-safe; a committed sync clears it. */
    connectionError: text("connection_error"),
    connectionErrorKind: connectionErrorKindEnum("connection_error_kind"),
    createdAt: createdAt(),
    id: uuid("id").defaultRandom().primaryKey(),
    /** When the last sync that committed started. */
    introspectedAt: timestamp("introspected_at", { withTimezone: true }),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    organizationId: organizationId(),
    /** When the sample was built; null for a database people connected. */
    sampleBuiltAt: timestamp("sample_built_at", { withTimezone: true }),
    schemas: text("schemas")
      .array()
      .default(sql`'{public}'::text[]`)
      .notNull(),
    /** Bumped on every connection change and part of the pool cache key, so no edit reuses a pool. */
    secretVersion: integer("secret_version").default(1).notNull(),
    /** Its credentials, sealed by `crypto/secret-box.ts` and bound to the row (`dataSourceSecretAad`). */
    secrets: text("secrets"),
    /** The sync under way: the background-sync lease, cleared by its outcome. */
    syncClaimedAt: timestamp("sync_claimed_at", { withTimezone: true }),
    /** Why the last sync failed, client-safe. */
    syncError: text("sync_error"),
    syncFailedAt: timestamp("sync_failed_at", { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("data_source_org_name_key_idx").on(table.organizationId, table.nameKey),
    uniqueIndex("data_source_org_id_idx").on(table.organizationId, table.id),
    uniqueIndex("data_source_org_sample_idx")
      .on(table.organizationId)
      .where(sql`${table.sampleBuiltAt} IS NOT NULL`),
    check(
      "data_source_connection_error_check",
      sql`(${table.connectionError} is null) = (${table.connectionErrorKind} is null)`,
    ),
    check(
      "data_source_sync_error_check",
      sql`(${table.syncError} is null) = (${table.syncFailedAt} is null)`,
    ),
    index("data_source_bridge_idx").on(table.organizationId, table.bridgeId),
    foreignKey({
      columns: [table.organizationId, table.bridgeId],
      foreignColumns: [bridge.organizationId, bridge.id],
      name: "data_source_bridge_fk",
    }),
  ],
);

const labelAttributeColumn: () => AnyPgColumn = () => attribute.id;

export const crmObject = pgTable.withRLS(
  "object",
  {
    approxRows: bigint("approx_rows", { mode: "number" }),
    canDelete: boolean("can_delete").default(false).notNull(),
    canInsert: boolean("can_insert").default(false).notNull(),
    canUpdate: boolean("can_update").default(false).notNull(),
    createdAt: createdAt(),
    dataSourceId: uuid("data_source_id").notNull(),
    description: text("description"),
    drift: attributeDriftEnum("drift").default("ok").notNull(),
    icon: text("icon").default("box").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    /** Left out of the sidebar and lists to declutter them; still readable by anyone. */
    isHidden: boolean("is_hidden").default(false).notNull(),
    labelAttributeId: uuid("label_attribute_id").references(labelAttributeColumn, {
      onDelete: "set null",
    }),
    labelPlural: text("label_plural").notNull(),
    labelSingular: text("label_singular").notNull(),
    nameKey: text("name_key").notNull(),
    organizationId: organizationId(),
    position: integer("position").default(0).notNull(),
    /**
     * Key columns in order, never empty (`object_primary_key_check`): null while keyless. Written
     * at insert, then only by `designateKey`, keyless to keyed (`objects.setKey`, or a sync that
     * finds the table keyed); read as `KeyColumns` through `toKeyColumns`.
     */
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
    check(
      "object_primary_key_check",
      sql`${table.primaryKey} is null or cardinality(${table.primaryKey}) > 0`,
    ),
  ],
);

export const attribute = pgTable.withRLS(
  "attribute",
  {
    columnName: text("column_name").notNull(),
    config: jsonb("config").$type<AttributeConfig>().default({}).notNull(),
    createdAt: createdAt(),
    description: text("description"),
    drift: attributeDriftEnum("drift").default("ok").notNull(),
    hasDefault: boolean("has_default").default(false).notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    isArray: boolean("is_array").default(false).notNull(),
    isHidden: boolean("is_hidden").default(false).notNull(),
    isNullable: boolean("is_nullable").default(true).notNull(),
    isReadOnly: boolean("is_read_only").default(false).notNull(),
    label: text("label").notNull(),
    labelKey: text("label_key").notNull(),
    objectId: uuid("object_id").notNull(),
    organizationId: organizationId(),
    position: integer("position").default(0).notNull(),
    slug: text("slug").notNull(),
    sourceType: text("source_type").notNull(),
    /** A core field type (`text`, `select`, …): field types are core's. */
    type: text("type").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("attribute_object_slug_idx").on(table.objectId, table.slug),
    uniqueIndex("attribute_object_label_idx").on(table.objectId, table.labelKey),
    uniqueIndex("attribute_object_column_idx").on(table.objectId, table.columnName),
    index("attribute_org_object_idx").on(table.organizationId, table.objectId),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "attribute_object_fk",
    }).onDelete("cascade"),
  ],
);

const automationColumn: () => AnyPgColumn = () => automation.id;

/**
 * An agent session (a thread or a job), run by one eve session at a time (a thread may outlive
 * several), tombstoned (`deleted_at`) until its eve session is ended.
 */
export const agentSession = pgTable.withRLS(
  "agent_session",
  {
    /** The automation this run is one of: its next run waits until this one settles. */
    automationId: uuid("automation_id").references(automationColumn, { onDelete: "set null" }),
    /** What a run's start claimed from its automation's queue: put back if the start never lands. */
    automationClaim: jsonb("automation_claim").$type<AutomationClaim>(),
    budgetCents: integer("budget_cents").notNull(),
    /** A job a person cancelled: its tools are refused from then on. */
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    /**
     * What each copy `fan_out` runs has cost so far, by its eve session id: counted against the
     * budget beside `costCents` until the eve session's own cost includes theirs.
     */
    copyCostCents: jsonb("copy_cost_cents").$type<Record<string, number>>().default({}).notNull(),
    costCents: integer("cost_cents").default(0).notNull(),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** What the eve session it runs now has cost so far, counted in `costCents`. */
    eveSessionCostCents: integer("eve_session_cost_cents").default(0).notNull(),
    /** The eve session it runs on: a thread's next message starts another once this one ended. */
    eveSessionId: text("eve_session_id").unique(),
    /** Which of its eve sessions it runs now, or starts next: a thread's events order by it. */
    eveSessionNumber: integer("eve_session_number").default(1).notNull(),
    /** When the eve session it runs now began: a thread's next one starts once it's a week old. */
    eveSessionStartedAt: timestamp("eve_session_started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    kind: agentSessionKindEnum("kind").notNull(),
    objectId: uuid("object_id").references(() => crmObject.id, { onDelete: "set null" }),
    organizationId: organizationId(),
    /** Parsed on every read: a job an external client started acts as that client. */
    principal: jsonb("principal").$type<JsonObject>().notNull(),
    progressTotal: integer("progress_total"),
    /** Written only by `agent/session-state.ts`, read through its `phaseOf`. */
    status: agentSessionStatusEnum("status").default("starting").notNull(),
    stopReason: agentSessionEndingEnum("stop_reason"),
    title: text("title").notNull(),
    updatedAt: updatedAt(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    index("agent_session_org_kind_idx").on(table.organizationId, table.kind, table.createdAt),
    index("agent_session_user_idx").on(table.userId),
    index("agent_session_object_idx").on(table.objectId),
    index("agent_session_automation_idx").on(table.automationId, table.createdAt),
    uniqueIndex("agent_session_org_id_idx").on(table.organizationId, table.id),
    index("agent_session_starting_idx")
      .on(table.createdAt)
      .where(sql`${table.status} = 'starting' and ${table.deletedAt} is null`),
    index("agent_session_retired_idx")
      .on(table.deletedAt)
      .where(sql`${table.deletedAt} is not null`),
    index("agent_session_releasable_idx")
      .on(table.endedAt)
      .where(
        sql`${table.kind} <> 'thread' and ${table.status} in ('ended', 'failed') and ${table.eveSessionId} is not null and ${table.deletedAt} is null`,
      ),
    index("agent_session_silent_idx")
      .on(table.updatedAt)
      .where(
        sql`${table.kind} <> 'thread' and ${table.status} = 'running' and ${table.deletedAt} is null`,
      ),
    // WARNING: push never alters an existing check: a changed check needs a new name.
    check(
      "agent_session_ended_check",
      sql`(${table.status} in ('ended', 'failed')) = (${table.endedAt} is not null) and (${table.endedAt} is null) = (${table.stopReason} is null)`,
    ),
    check(
      "agent_session_eve_check",
      sql`${table.status} not in ('running', 'idle') or ${table.eveSessionId} is not null`,
    ),
    check(
      "agent_session_kind_check",
      sql`(${table.kind} = 'thread' or ${table.status} <> 'idle') and (${table.kind} <> 'thread' or ${table.cancelRequestedAt} is null)`,
    ),
  ],
);

/**
 * What wakes the agent on its own, and what it then does, run as `user_id` at `scope`. One run at
 * a time: what arrives meanwhile waits in `queue` (ids only, never a record's values), cleared
 * when the next run starts.
 */
export const automation = pgTable.withRLS(
  "automation",
  {
    connectionIds: uuid("connection_ids")
      .array()
      .default(sql`'{}'::uuid[]`)
      .notNull(),
    createdAt: createdAt(),
    /** sha256 of a webhook trigger's secret, hex; null for any other trigger. */
    hookSecretHash: text("hook_secret_hash"),
    id: uuid("id").defaultRandom().primaryKey(),
    /** When a schedule last woke it. */
    lastTickAt: timestamp("last_tick_at", { withTimezone: true }),
    name: text("name").notNull(),
    organizationId: organizationId(),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    prompt: text("prompt").notNull(),
    queue: jsonb("queue").$type<QueuedChange[]>().default([]).notNull(),
    /** Changes beyond the queue's cap, counted for the run that takes them. */
    queueOverflow: integer("queue_overflow").default(0).notNull(),
    scope: accessScopeEnum("scope").notNull(),
    /** Parsed on every read (`storedTriggerSchema`). */
    trigger: jsonb("trigger").$type<StoredTrigger>().notNull(),
    updatedAt: updatedAt(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    uniqueIndex("automation_org_id_idx").on(table.organizationId, table.id),
    index("automation_org_idx").on(table.organizationId, table.createdAt),
    check(
      "automation_hook_check",
      sql`(${table.trigger}->>'kind' = 'webhook') = (${table.hookSecretHash} is not null)`,
    ),
  ],
);

const ONE_SHOT_FEATURE_LIST = ONE_SHOT_AI_FEATURES.map((feature) => `'${feature}'`).join(", ");

/**
 * AI spend as it is recorded: what usage and billing count, by when it was spent. One row per
 * increase of an agent session's cost, or per one-shot model call, which has no session (a SQL
 * console completion, edit or fix, an Ask AI filter). In cents to the ten-thousandth: a short
 * call costs a fraction of one. Kept when its session is purged, so `agent_session_id` names no
 * row then.
 */
export const aiSpend = pgTable.withRLS(
  "ai_spend",
  {
    agentSessionId: uuid("agent_session_id"),
    cents: numeric("cents", { mode: "number", precision: 14, scale: 4 }).notNull(),
    feature: aiFeatureEnum("feature").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: organizationId(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("ai_spend_org_recorded_idx").on(table.organizationId, table.recordedAt),
    check("ai_spend_cents_check", sql`${table.cents} > 0`),
    check(
      "ai_spend_session_check",
      sql`(${table.agentSessionId} is null) = (${table.feature} in (${sql.raw(ONE_SHOT_FEATURE_LIST)}))`,
    ),
  ],
);

/** A table as a copy plans it, then the rows copied so far. */
export interface CopiedTable {
  from: { schema: string; table: string };
  rows: number | null;
  skippedForeignKeys: string[];
  to: { schema: string; table: string };
}

/** What a copy a bridge runs needs once it reports back: who started it, and what it ran. */
export interface BridgedCopy {
  actor: Actor;
  agentSessionId: string | null;
  statements: string[];
}

/** One copy of tables between data sources: its plan and progress, never a row. */
export const tableCopy = pgTable.withRLS(
  "table_copy",
  {
    createdAt: createdAt(),
    error: text("error"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    fromDataSourceId: uuid("from_data_source_id").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    mode: tableCopyModeEnum("mode").notNull(),
    /** Set while a bridge's computer runs it (a side of it is bridged), else null. */
    onBridge: jsonb("on_bridge").$type<BridgedCopy>(),
    organizationId: organizationId(),
    /** Its last progress: a running copy silent for long is interrupted. */
    progressAt: timestamp("progress_at", { withTimezone: true }),
    startedBy: text("started_by").references(() => user.id, { onDelete: "set null" }),
    state: tableCopyStateEnum("state").default("running").notNull(),
    tables: jsonb("tables").$type<CopiedTable[]>().notNull(),
    toDataSourceId: uuid("to_data_source_id").notNull(),
  },
  (table) => [
    uniqueIndex("table_copy_org_id_idx").on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.fromDataSourceId],
      foreignColumns: [dataSource.organizationId, dataSource.id],
      name: "table_copy_from_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.toDataSourceId],
      foreignColumns: [dataSource.organizationId, dataSource.id],
      name: "table_copy_to_fk",
    }).onDelete("cascade"),
    check(
      "table_copy_outcome_check",
      sql`(${table.state} = 'running') = (${table.finishedAt} is null) and (${table.state} = 'failed') = (${table.error} is not null)`,
    ),
  ],
);

/** An MCP server the workspace's agents may use; its headers sealed (`mcpServerSecretAad`). */
export const mcpServer = pgTable.withRLS(
  "mcp_server",
  {
    allowedTools: text("allowed_tools")
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    createdAt: createdAt(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    headerNames: text("header_names")
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    organizationId: organizationId(),
    secrets: text("secrets"),
    /** Bumped on every change of its address or headers, so an agent's open client isn't reused. */
    secretVersion: integer("secret_version").default(1).notNull(),
    updatedAt: updatedAt(),
    url: text("url").notNull(),
  },
  (table) => [
    uniqueIndex("mcp_server_org_name_idx").on(table.organizationId, table.name),
    uniqueIndex("mcp_server_org_id_idx").on(table.organizationId, table.id),
  ],
);

/**
 * What a thread said, as the panel shows it (`ThreadEvent`): eve deletes an ended session's
 * history, and a thread outlives its eve sessions. Keyed by where eve recorded each event.
 */
export const threadEvent = pgTable.withRLS(
  "thread_event",
  {
    agentSessionId: uuid("agent_session_id").notNull(),
    createdAt: createdAt(),
    eveSessionNumber: integer("eve_session_number").notNull(),
    event: jsonb("event").$type<ThreadEvent>().notNull(),
    index: integer("index").notNull(),
    line: integer("line").notNull(),
    organizationId: organizationId(),
  },
  (table) => [
    primaryKey({
      columns: [table.agentSessionId, table.eveSessionNumber, table.line, table.index],
    }),
    index("thread_event_created_idx").on(table.createdAt),
    foreignKey({
      columns: [table.organizationId, table.agentSessionId],
      foreignColumns: [agentSession.organizationId, agentSession.id],
      name: "thread_event_agent_session_fk",
    }).onDelete("cascade"),
  ],
);

/** An `irreversible` call by a key, app or agent, held for a person's approval, replayed as the asker. */
export const pendingApproval = pgTable.withRLS(
  "pending_approval",
  {
    agentSessionId: uuid("agent_session_id").references(() => agentSession.id, {
      onDelete: "set null",
    }),
    /** It ran at once under an allowance, never waiting: `decided_by` gave the allowance. */
    byAllowance: boolean("by_allowance").default(false).notNull(),
    createdAt: createdAt(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
    error: text("error"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    /** Sealed like `data_source.secrets`, bound to the row: it may carry customer data. */
    input: text("input").notNull(),
    /** sha256 of the input, hex: an approved replay must carry the same input. */
    inputHash: text("input_hash").notNull(),
    organizationId: organizationId(),
    /** What a run answered that anyone deciding may read (a count), never the answer itself. */
    outcome: text("outcome"),
    procedure: text("procedure").notNull(),
    requesterId: text("requester_id").notNull(),
    requesterKind: approvalRequesterKindEnum("requester_kind").notNull(),
    requesterLabel: text("requester_label").notNull(),
    /** A connected app's scope as it asked, which its token can hold below its consent's. */
    requesterScope: accessScopeEnum("requester_scope"),
    result: jsonb("result").$type<JsonValue>(),
    status: approvalStatusEnum("status").default("pending").notNull(),
    /** What people are shown, secrets masked. */
    summary: text("summary").notNull(),
    /** Sealed, like the input: the records the call hits, by label, which are customer data. */
    targets: text("targets"),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("pending_approval_org_status_idx").on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    index("pending_approval_session_idx").on(table.agentSessionId),
    index("pending_approval_decided_by_idx").on(table.decidedBy),
    // WARNING: push never alters a check's body (rename it), and fails retyping an enum a check names when the enum loses a value.
    check(
      "pending_approval_decision_check",
      sql`(${table.status} = 'approved' or ${table.status} = 'rejected') = (${table.decidedAt} is not null)`,
    ),
    check(
      "pending_approval_result_check",
      sql`(${table.result} is null or ${table.error} is null) and (${table.status} = 'approved' or (${table.result} is null and ${table.error} is null))`,
    ),
    check(
      "pending_approval_run_outcome_check",
      sql`${table.outcome} is null or ${table.result} is not null`,
    ),
    check(
      "pending_approval_requester_check",
      sql`(${table.requesterKind} = 'oauth') = (${table.requesterScope} is not null) and (${table.requesterKind} = 'agent' or ${table.agentSessionId} is null)`,
    ),
    check(
      "pending_approval_by_allowance_check",
      sql`not ${table.byAllowance} or ${table.status} = 'approved'`,
    ),
  ],
);

/**
 * A tool an admin always allows one agent: its irreversible calls to that procedure run at once,
 * each recorded as an approval. It goes with its agent: a thread's session, a key, an app's grant.
 */
export const approvalAllowance = pgTable.withRLS(
  "approval_allowance",
  {
    agentSessionId: uuid("agent_session_id"),
    apiKeyId: text("api_key_id"),
    createdAt: createdAt(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    id: uuid("id").defaultRandom().primaryKey(),
    oauthConsentId: text("oauth_consent_id"),
    organizationId: organizationId(),
    procedure: text("procedure").notNull(),
  },
  (table) => [
    unique("approval_allowance_key")
      .on(
        table.organizationId,
        table.agentSessionId,
        table.apiKeyId,
        table.oauthConsentId,
        table.procedure,
      )
      .nullsNotDistinct(),
    index("approval_allowance_api_key_idx").on(table.organizationId, table.apiKeyId),
    index("approval_allowance_oauth_consent_idx").on(table.organizationId, table.oauthConsentId),
    index("approval_allowance_created_by_idx").on(table.createdBy),
    foreignKey({
      columns: [table.organizationId, table.agentSessionId],
      foreignColumns: [agentSession.organizationId, agentSession.id],
      name: "approval_allowance_agent_session_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.apiKeyId],
      foreignColumns: [apikey.referenceId, apikey.id],
      name: "approval_allowance_api_key_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.oauthConsentId],
      foreignColumns: [oauthConsent.referenceId, oauthConsent.id],
      name: "approval_allowance_oauth_consent_fk",
    }).onDelete("cascade"),
    check(
      "approval_allowance_agent_check",
      sql`num_nonnulls(${table.agentSessionId}, ${table.apiKeyId}, ${table.oauthConsentId}) = 1`,
    ),
  ],
);

/**
 * The 90-day prune's predicate, and its partial index's: the two must match for the planner to use
 * the index. Kinds inlined, since drizzle-kit writes a predicate unbound.
 */
export const unclearedActivity = (columns: { kind: AnyPgColumn; payload: AnyPgColumn }) =>
  sql`${columns.kind} in (${sql.raw(CLEARED_ACTIVITY_KINDS.map((kind) => `'${kind}'`).join(", "))}) and not (${columns.payload} ? 'cleared')`;

/** Written best effort after the source committed: an entry may be missing, never a change. */
export const activity = pgTable.withRLS(
  "activity",
  {
    actor: jsonb("actor").$type<Actor>().notNull(),
    /** The agent session that made the change, if one did: a job's progress counts these. */
    agentSessionId: uuid("agent_session_id").references(() => agentSession.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    id: uuid("id").defaultRandom().primaryKey(),
    kind: activityKindEnum("kind").notNull(),
    objectId: uuid("object_id"),
    organizationId: organizationId(),
    payload: jsonb("payload").$type<ActivityPayload>().notNull(),
    recordId: text("record_id"),
    revertsId: uuid("reverts_id"),
    /** The person the change was made for; the actor may be their agent. */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    index("activity_org_created_idx").on(table.organizationId, table.createdAt),
    index("activity_record_idx").on(
      table.organizationId,
      table.objectId,
      table.recordId,
      table.createdAt,
    ),
    index("activity_user_idx").on(table.userId),
    index("activity_agent_session_idx").on(table.agentSessionId),
    index("activity_uncleared_idx").on(table.createdAt).where(unclearedActivity(table)),
    uniqueIndex("activity_reverts_idx")
      .on(table.revertsId)
      .where(sql`${table.revertsId} is not null`),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "activity_object_fk",
    }).onDelete("cascade"),
  ],
);

/** Its type and config live in its layers (`layer`, target `view`). */
export const view = pgTable.withRLS(
  "view",
  {
    createdAt: createdAt(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    objectId: uuid("object_id").notNull(),
    organizationId: organizationId(),
    position: integer("position").default(0).notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("view_object_idx").on(table.objectId),
    index("view_created_by_idx").on(table.createdBy),
    uniqueIndex("view_org_id_idx").on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "view_object_fk",
    }).onDelete("cascade"),
  ],
);

/**
 * A view published read-only at `/share/<token>`: its token is derived from the id with a server
 * key, never stored, and its rows are read from the source on every visit, never kept here.
 */
export const viewLink = pgTable.withRLS(
  "view_link",
  {
    applyFilters: boolean("apply_filters").default(true).notNull(),
    createdAt: createdAt(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    description: text("description"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    organizationId: organizationId(),
    passwordHash: text("password_hash"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    rowLimit: integer("row_limit").notNull(),
    viewId: uuid("view_id").notNull(),
  },
  (table) => [
    index("view_link_org_view_idx").on(table.organizationId, table.viewId),
    index("view_link_created_by_idx").on(table.createdBy),
    check("view_link_row_limit_check", sql`${table.rowLimit} between 100 and 10000`),
    foreignKey({
      columns: [table.organizationId, table.viewId],
      foreignColumns: [view.organizationId, view.id],
      name: "view_link_view_fk",
    }).onDelete("cascade"),
  ],
);

export const pluginInstallation = pgTable.withRLS(
  "plugin_installation",
  {
    createdAt: createdAt(),
    /** Null until an admin sets it: the plugin follows its tier. Core plugins never get a value. */
    enabled: boolean("enabled"),
    organizationId: organizationId(),
    pluginId: text("plugin_id").notNull(),
    settings: jsonb("settings").$type<JsonObject>().default({}).notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.pluginId] })],
);

/** What a workspace's admins chose for its agents; without a row, every default. */
export const aiSettings = pgTable.withRLS("ai_settings", {
  /** An AI Gateway model id; null runs the deployment's default. */
  model: text("model"),
  organizationId: organizationId().primaryKey(),
  updatedAt: updatedAt(),
});

/** What a key (better-auth's `apikey`) carries beyond the plugin; a key without a row is refused. */
export const apiKeyIssuer = pgTable.withRLS(
  "api_key_issuer",
  {
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    /** No FK on purpose: a creator who left and is re-invited gets a new `member.id`; the key stays dead. */
    creatorMemberId: text("creator_member_id").notNull(),
    /** The OAuth grant an agent made this key with: revoking the grant revokes this key. */
    issuedByConsentId: text("issued_by_consent_id").references(() => oauthConsent.id, {
      onDelete: "set null",
    }),
    /**
     * The key an agent made this one with: revoking it revokes this one, which expires no later and
     * goes with it.
     */
    issuedByKeyId: text("issued_by_key_id"),
    issuedByName: text("issued_by_name"),
    keyId: text("key_id").primaryKey(),
    organizationId: organizationId(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    scope: accessScopeEnum("scope").notNull(),
  },
  (table) => [
    index("api_key_issuer_org_idx").on(table.organizationId),
    index("api_key_issuer_created_by_idx").on(table.createdBy),
    index("api_key_issuer_issued_by_key_idx").on(table.organizationId, table.issuedByKeyId),
    index("api_key_issuer_issued_by_consent_idx").on(table.issuedByConsentId),
    check(
      "api_key_issuer_one_issuer_check",
      sql`${table.issuedByConsentId} is null or ${table.issuedByKeyId} is null`,
    ),
    foreignKey({
      columns: [table.organizationId, table.keyId],
      foreignColumns: [apikey.referenceId, apikey.id],
      name: "api_key_issuer_key_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.issuedByKeyId],
      foreignColumns: [apikey.referenceId, apikey.id],
      name: "api_key_issuer_issued_by_key_fk",
    }).onDelete("cascade"),
  ],
);

export const layer = pgTable.withRLS(
  "layer",
  {
    createdAt: createdAt(),
    /** Sparse: a path it leaves out inherits the layer below. */
    fields: jsonb("fields").$type<LayerFields>().notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    objectId: uuid("object_id"),
    organizationId: organizationId(),
    pluginId: text("plugin_id"),
    /** Picks which of `view_id`, `object_id`, `plugin_id` is set, and only that one. */
    target: layerTargetEnum("target").notNull(),
    updatedAt: updatedAt(),
    /** The member whose own (Just me) layer it is; null for everyone's. */
    userId: text("user_id"),
    viewId: uuid("view_id"),
  },
  (table) => [
    unique("layer_target_key")
      .on(
        table.organizationId,
        table.target,
        table.viewId,
        table.objectId,
        table.pluginId,
        table.userId,
      )
      .nullsNotDistinct(),
    index("layer_view_idx").on(table.organizationId, table.viewId),
    index("layer_object_idx").on(table.organizationId, table.objectId),
    index("layer_member_idx").on(table.organizationId, table.userId),
    check(
      "layer_target_check",
      sql`(${table.target} = 'view') = (${table.viewId} is not null) and (${table.target} = 'record') = (${table.objectId} is not null) and (${table.target} = 'plugin') = (${table.pluginId} is not null)`,
    ),
    foreignKey({
      columns: [table.organizationId, table.viewId],
      foreignColumns: [view.organizationId, view.id],
      name: "layer_view_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "layer_object_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.userId],
      foreignColumns: [member.organizationId, member.userId],
      name: "layer_member_fk",
    }).onDelete("cascade"),
  ],
);

export const waitlist = pgTable.withRLS(
  "waitlist",
  {
    /** When an operator let it in; null while it waits. */
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: text("approved_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    email: text("email").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
  },
  (table) => [
    uniqueIndex("waitlist_email_idx").on(sql`lower(${table.email})`),
    index("waitlist_approved_by_idx").on(table.approvedBy),
    check(
      "waitlist_approved_check",
      sql`${table.approvedBy} is null or ${table.approvedAt} is not null`,
    ),
  ],
);
