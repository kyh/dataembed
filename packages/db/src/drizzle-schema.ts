import { CREDENTIAL_KINDS, SCOPES } from "@repo/contract/access";
import type { ActivityPayload } from "@repo/contract/activity/activity-schema";
import { ACTIVITY_KINDS, CLEARED_ACTIVITY_KINDS } from "@repo/contract/activity/activity-schema";
import {
  AGENT_SESSION_END_REASONS,
  AGENT_SESSION_KINDS,
  AGENT_SESSION_STATUSES,
} from "@repo/contract/agent/agent-schema";
import { AI_FEATURES, ONE_SHOT_AI_FEATURES } from "@repo/contract/ai/ai-schema";
import { STORED_APPROVAL_STATUSES } from "@repo/contract/approval/approval-schema";
import type {
  AutomationClaim,
  QueuedChange,
  StoredTrigger,
} from "@repo/contract/automation/automation-schema";
import { FRAME_KINDS } from "@repo/contract/bridge/bridge-frames";
import {
  ACCESS_MODES,
  CONNECTION_ERROR_KINDS,
  DEFAULT_ACCESS_MODE,
  RELATION_KINDS,
} from "@repo/contract/data-source/data-source-schema";
import type { FieldConfig } from "@repo/contract/field/field-schema";
import type { LayerEntries } from "@repo/contract/layer/layer-schema";
import { LAYER_TARGET_KINDS } from "@repo/contract/layer/layer-schema";
import {
  STORED_TABLE_COPY_STATES,
  TABLE_COPY_MODES,
} from "@repo/contract/table-copy/table-copy-schema";
import type { ThreadEvent } from "@repo/contract/thread/thread-event-schema";
import type { Actor, JsonObject } from "@repo/contract/value/value-schema";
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
  primaryKey,
  snakeCase,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { baseColumns } from "./base-columns.ts";
import { apiKeys, connectedApps, members, users, workspaces } from "./drizzle-schema-auth.ts";
import { oneOf } from "./one-of.ts";
import type { Sealed } from "./sealed.ts";

/** The unique indexes on a name: a write that breaks one is answered as the name being taken. */
export const NAME_INDEXES = {
  bridge: "bridges_workspace_id_name_key_index",
  dataSource: "data_sources_name_index",
  field: "fields_name_index",
  object: "objects_name_index",
} as const;

/** One sample per workspace: an insert that breaks it lost a race to another build. */
export const SAMPLE_INDEX = "data_sources_sample_index";

/** One pending pairing per key: a write that breaks it reuses a key whose pairing is confirmed already. */
export const BRIDGE_PAIRING_INDEX = "bridges_pairing_code_hash_index";

const workspaceId = () =>
  uuid()
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" });

export const accessMode = pgEnum("access_mode", ACCESS_MODES);
export const connectionErrorKind = pgEnum("connection_error_kind", CONNECTION_ERROR_KINDS);
export const relationKind = pgEnum("relation_kind", RELATION_KINDS);
export const activityKind = pgEnum("activity_kind", ACTIVITY_KINDS);
export const layerTargetKind = pgEnum("layer_target_kind", LAYER_TARGET_KINDS);
export const agentSessionKind = pgEnum("agent_session_kind", AGENT_SESSION_KINDS);
export const agentSessionStatus = pgEnum("agent_session_status", AGENT_SESSION_STATUSES);
export const agentSessionEndReason = pgEnum("agent_session_end_reason", AGENT_SESSION_END_REASONS);
export const approvalStatus = pgEnum("approval_status", STORED_APPROVAL_STATUSES);
export const credentialKind = pgEnum("credential_kind", CREDENTIAL_KINDS);
export const scope = pgEnum("scope", SCOPES);

export const tableCopyMode = pgEnum("table_copy_mode", TABLE_COPY_MODES);
export const tableCopyState = pgEnum("table_copy_state", STORED_TABLE_COPY_STATES);
export const aiFeature = pgEnum("ai_feature", AI_FEATURES);
export const bridgeFrameKind = pgEnum("bridge_frame_kind", FRAME_KINDS);
const BRIDGE_FRAME_DIRECTIONS = ["to_bridge", "to_server"] as const;
export const bridgeFrameDirection = pgEnum("bridge_frame_direction", BRIDGE_FRAME_DIRECTIONS);

/**
 * A computer that runs its local sources' statements (`bridge/bridges.ts`): each source names its
 * own host and port there. One state at a time (`bridges_phase_check`): pairing (the hash of a
 * one-use code, or of the secret the computer keeps), paired (its credential's hash) or revoked.
 * It acts for the member who paired it, and only while that membership stands.
 */
export const bridges = snakeCase.table.withRLS(
  "bridges",
  {
    ...baseColumns,
    /** No FK on purpose, as `api_key_issuances.created_by_member_id`: a rejoined member gets a new id. */
    createdByMemberId: uuid().notNull(),
    /** When it last asked for frames. */
    lastSeenAt: timestamp({ withTimezone: true }),
    name: text().notNull(),
    nameKey: text().notNull(),
    /** Until when its last poll counts it online; a bridge that stops ends it then. */
    onlineUntil: timestamp({ withTimezone: true }),
    /** When it last polled in a protocol this server no longer speaks; a poll in today's clears it. */
    outdatedAt: timestamp({ withTimezone: true }),
    pairedAt: timestamp({ withTimezone: true }),
    pairingCodeHash: text(),
    pairingExpiresAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    tokenHash: text(),
    workspaceId: workspaceId(),
  },
  (table) => [
    uniqueIndex().on(table.workspaceId, table.id),
    uniqueIndex(NAME_INDEXES.bridge).on(table.workspaceId, table.nameKey),
    uniqueIndex().on(table.tokenHash),
    uniqueIndex(BRIDGE_PAIRING_INDEX).on(table.pairingCodeHash),
    check(
      "bridges_phase_check",
      sql`(${table.pairingCodeHash} is not null and ${table.pairingExpiresAt} is not null and ${table.tokenHash} is null and ${table.revokedAt} is null) or (${table.pairingCodeHash} is null and ${table.pairingExpiresAt} is null and ${table.tokenHash} is not null and ${table.pairedAt} is not null and ${table.revokedAt} is null) or (${table.pairingCodeHash} is null and ${table.pairingExpiresAt} is null and ${table.tokenHash} is null and ${table.revokedAt} is not null)`,
    ),
  ],
);

/**
 * Bytes on their way through a bridge: deleted by the read that takes them, an untaken one pruned
 * (`relay.ts`), so never a store of what they carry. Not UNLOGGED: drizzle-kit can't declare it.
 */
export const bridgeFrames = snakeCase.table.withRLS(
  "bridge_frames",
  {
    bridgeId: uuid().notNull(),
    createdAt: baseColumns.createdAt,
    direction: bridgeFrameDirection().notNull(),
    kind: bridgeFrameKind().notNull(),
    payload: bytea().notNull(),
    seq: bigint({ mode: "number" }).notNull(),
    tunnelId: uuid().notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    primaryKey({ columns: [table.bridgeId, table.tunnelId, table.direction, table.seq] }),
    index().on(table.createdAt),
    foreignKey({
      columns: [table.workspaceId, table.bridgeId],
      foreignColumns: [bridges.workspaceId, bridges.id],
    }).onDelete("cascade"),
  ],
);

export const dataSources = snakeCase.table.withRLS(
  "data_sources",
  {
    ...baseColumns,
    accessMode: accessMode().default(DEFAULT_ACCESS_MODE).notNull(),
    /** The bridge it connects through; null connects directly. */
    bridgeId: uuid(),
    checkedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    /** Never a secret; parsed on every read (`connectionOfStored`). */
    connection: jsonb().$type<JsonObject>().notNull(),
    /** Why the last connection check failed, client-safe; a committed sync clears it. */
    connectionError: text(),
    connectionErrorKind: connectionErrorKind(),
    /** Bumped on every connection change and part of the pool cache key, so no edit reuses a pool. */
    connectionVersion: integer().default(1).notNull(),
    /** When the last sync that committed started. */
    introspectedAt: timestamp({ withTimezone: true }),
    name: text().notNull(),
    nameKey: text().notNull(),
    /** When the sample was built; null for a database people connected. */
    sampleBuiltAt: timestamp({ withTimezone: true }),
    schemas: text()
      .array()
      .default(sql`'{public}'::text[]`)
      .notNull(),
    /** Its credentials, sealed by `crypto/secret-box.ts` and bound to the row (`dataSourceSecretAad`). */
    secrets: text().$type<Sealed>(),
    /** The sync under way: the background-sync lease, cleared by its outcome. */
    syncClaimedAt: timestamp({ withTimezone: true }),
    /** Why the last sync failed, client-safe. */
    syncError: text(),
    syncFailedAt: timestamp({ withTimezone: true }),
    workspaceId: workspaceId(),
  },
  (table) => [
    uniqueIndex(NAME_INDEXES.dataSource).on(table.workspaceId, table.nameKey),
    uniqueIndex().on(table.workspaceId, table.id),
    uniqueIndex(SAMPLE_INDEX)
      .on(table.workspaceId)
      .where(sql`${table.sampleBuiltAt} IS NOT NULL`),
    check(
      "data_sources_connection_error_check",
      sql`(${table.connectionError} is null) = (${table.connectionErrorKind} is null)`,
    ),
    check(
      "data_sources_sync_error_check",
      sql`(${table.syncError} is null) = (${table.syncFailedAt} is null)`,
    ),
    check(
      "data_sources_local_secrets_check",
      sql`${table.bridgeId} is null or ${table.secrets} is null`,
    ),
    check(
      "data_sources_sample_direct_check",
      sql`${table.sampleBuiltAt} is null or ${table.bridgeId} is null`,
    ),
    index().on(table.workspaceId, table.bridgeId),
    foreignKey({
      columns: [table.workspaceId, table.bridgeId],
      foreignColumns: [bridges.workspaceId, bridges.id],
    }),
  ],
);

const labelFieldColumn: () => AnyPgColumn = () => fields.id;

export const objects = snakeCase.table.withRLS(
  "objects",
  {
    ...baseColumns,
    approxRows: bigint({ mode: "number" }),
    dataSourceId: uuid().notNull(),
    /** The last-synced Postgres grants: a write's verdict is `capabilities.ts`'s. */
    deleteGranted: boolean().default(false).notNull(),
    description: text(),
    /** Left out of the sidebar and lists to declutter them; still readable by anyone. */
    hidden: boolean().default(false).notNull(),
    icon: text().default("box").notNull(),
    insertGranted: boolean().default(false).notNull(),
    /**
     * Key columns in order, never empty (`objects_key_columns_check`): null while keyless. Written
     * at insert, then only by `designateKey`, keyless to keyed (`objects.setKey`, or a sync that
     * finds the table keyed); read as `KeyColumns` through `toKeyColumns`.
     */
    keyColumns: text().array(),
    labelFieldId: uuid().references(labelFieldColumn, {
      onDelete: "set null",
    }),
    labelPlural: text().notNull(),
    labelPluralKey: text().notNull(),
    labelSingular: text().notNull(),
    /** Its table is gone from its database: a sync that finds it again clears this. */
    missing: boolean().default(false).notNull(),
    position: integer().default(0).notNull(),
    relationKind: relationKind().notNull(),
    slug: text().notNull(),
    sourceSchema: text().notNull(),
    sourceTable: text().notNull(),
    updateGranted: boolean().default(false).notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    uniqueIndex().on(table.workspaceId, table.slug),
    uniqueIndex(NAME_INDEXES.object).on(table.workspaceId, table.labelPluralKey),
    uniqueIndex().on(table.workspaceId, table.id),
    index().on(table.labelFieldId),
    foreignKey({
      columns: [table.workspaceId, table.dataSourceId],
      foreignColumns: [dataSources.workspaceId, dataSources.id],
    }).onDelete("cascade"),
    uniqueIndex().on(table.dataSourceId, table.sourceSchema, table.sourceTable),
    check(
      "objects_key_columns_check",
      sql`${table.keyColumns} is null or cardinality(${table.keyColumns}) > 0`,
    ),
  ],
);

export const fields = snakeCase.table.withRLS(
  "fields",
  {
    ...baseColumns,
    config: jsonb().$type<FieldConfig>().default({}).notNull(),
    description: text(),
    hasDefault: boolean().default(false).notNull(),
    hidden: boolean().default(false).notNull(),
    isArray: boolean().default(false).notNull(),
    label: text().notNull(),
    labelKey: text().notNull(),
    /** Its column is gone from its table: a sync that finds it again clears this. */
    missing: boolean().default(false).notNull(),
    nullable: boolean().default(true).notNull(),
    objectId: uuid().notNull(),
    position: integer().default(0).notNull(),
    readOnly: boolean().default(false).notNull(),
    slug: text().notNull(),
    sourceColumn: text().notNull(),
    sourceType: text().notNull(),
    /** A core field type (`text`, `select`, …): field types are core's. */
    type: text().notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    uniqueIndex().on(table.objectId, table.slug),
    uniqueIndex(NAME_INDEXES.field).on(table.objectId, table.labelKey),
    uniqueIndex().on(table.objectId, table.sourceColumn),
    index().on(table.workspaceId, table.objectId),
    foreignKey({
      columns: [table.workspaceId, table.objectId],
      foreignColumns: [objects.workspaceId, objects.id],
    }).onDelete("cascade"),
  ],
);

const automationColumn: () => AnyPgColumn = () => automations.id;

/**
 * An agent session (a thread or a job), run by one eve session at a time (a thread may outlive
 * several), tombstoned (`deleted_at`) until its eve session is ended.
 */
export const agentSessions = snakeCase.table.withRLS(
  "agent_sessions",
  {
    ...baseColumns,
    /** What a run's start claimed from its automation's queue, held only while it is starting: put back if the start never lands. */
    automationClaim: jsonb().$type<AutomationClaim>(),
    /** The automation this run is one of: its next run waits until this one settles. */
    automationId: uuid().references(automationColumn, { onDelete: "set null" }),
    budgetCents: integer().notNull(),
    /** A job a person cancelled: its tools are refused from then on. */
    cancelRequestedAt: timestamp({ withTimezone: true }),
    /**
     * What each copy `fan_out` runs has cost so far, by its eve session id: counted against the
     * budget beside `costCents` until the eve session's own cost includes theirs.
     */
    copyCostCents: jsonb().$type<Record<string, number>>().default({}).notNull(),
    costCents: integer().default(0).notNull(),
    deletedAt: timestamp({ withTimezone: true }),
    endedAt: timestamp({ withTimezone: true }),
    endReason: agentSessionEndReason(),
    /** What the eve session it runs now has cost so far, counted in `costCents`. */
    eveSessionCostCents: integer().default(0).notNull(),
    /** The eve session it runs on: a thread's next message starts another once this one ended. */
    eveSessionId: text().unique(),
    /** Which of its eve sessions it runs now, or starts next: a thread's events order by it. */
    eveSessionNumber: integer().default(1).notNull(),
    /** When the eve session it runs now began: a thread's next one starts once it's a week old. */
    eveSessionStartedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    kind: agentSessionKind().notNull(),
    objectId: uuid().references(() => objects.id, { onDelete: "set null" }),
    progressTotal: integer(),
    /**
     * A job keeps the scope of the call that started it, so one an API key with write started
     * never acts with its person's admin; null for a thread, which holds its person's role's ceiling.
     */
    scope: scope(),
    /** Written only by `agent/session-state.ts`, read through its `phaseOf`. */
    status: agentSessionStatus().default("starting").notNull(),
    title: text().notNull(),
    /** The person it acts for. No FK, so the agent cron still ends a deleted account's sessions. */
    userId: uuid().notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    index().on(table.workspaceId, table.kind, table.createdAt),
    index().on(table.userId),
    index().on(table.objectId),
    index().on(table.automationId, table.createdAt),
    uniqueIndex().on(table.workspaceId, table.id),
    index("agent_sessions_starting_index")
      .on(table.createdAt)
      .where(sql`${table.status} = 'starting' and ${table.deletedAt} is null`),
    index("agent_sessions_retired_index")
      .on(table.deletedAt)
      .where(sql`${table.deletedAt} is not null`),
    index("agent_sessions_releasable_index")
      .on(table.endedAt)
      .where(
        sql`${table.kind} <> 'thread' and ${table.status} in ('ended', 'failed') and ${table.eveSessionId} is not null and ${table.deletedAt} is null`,
      ),
    index("agent_sessions_silent_index")
      .on(table.updatedAt)
      .where(
        sql`${table.kind} <> 'thread' and ${table.status} = 'running' and ${table.deletedAt} is null`,
      ),
    // WARNING: push never alters an existing check: a changed check needs a new name.
    check(
      "agent_sessions_ended_check",
      sql`(${table.status} in ('ended', 'failed')) = (${table.endedAt} is not null) and (${table.endedAt} is null) = (${table.endReason} is null)`,
    ),
    check(
      "agent_sessions_eve_check",
      sql`${table.status} not in ('running', 'idle') or ${table.eveSessionId} is not null`,
    ),
    check(
      "agent_sessions_kind_check",
      sql`(${table.kind} = 'thread' or ${table.status} <> 'idle') and (${table.kind} <> 'thread' or ${table.cancelRequestedAt} is null)`,
    ),
    check("agent_sessions_scope_check", sql`(${table.kind} = 'thread') = (${table.scope} is null)`),
    check(
      "agent_sessions_claim_check",
      sql`${table.automationClaim} is null or ${table.status} = 'starting'`,
    ),
  ],
);

/**
 * What wakes the agent on its own, and what it then does, run as `user_id` at `scope`. One run at
 * a time: what arrives meanwhile waits in `queue` (ids only, never a record's values), cleared
 * when the next run starts.
 */
export const automations = snakeCase.table.withRLS(
  "automations",
  {
    ...baseColumns,
    /** sha256 of a webhook trigger's secret, hex; null for any other trigger. */
    hookSecretHash: text(),
    /** When a schedule last woke it. */
    lastTickAt: timestamp({ withTimezone: true }),
    mcpServerIds: uuid()
      .array()
      .default(sql`'{}'::uuid[]`)
      .notNull(),
    name: text().notNull(),
    pausedAt: timestamp({ withTimezone: true }),
    prompt: text().notNull(),
    queue: jsonb().$type<QueuedChange[]>().default([]).notNull(),
    /** Changes beyond the queue's cap, counted for the run that takes them. */
    queueOverflow: integer().default(0).notNull(),
    scope: scope().notNull(),
    /** Parsed on every read (`storedTriggerSchema`). */
    trigger: jsonb().$type<StoredTrigger>().notNull(),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    workspaceId: workspaceId(),
  },
  (table) => [
    uniqueIndex().on(table.workspaceId, table.id),
    index().on(table.workspaceId, table.createdAt),
    index().on(table.userId),
    check(
      "automations_hook_check",
      sql`(${table.trigger}->>'kind' = 'webhook') = (${table.hookSecretHash} is not null)`,
    ),
  ],
);

/**
 * AI spend as it is recorded: what usage and billing count, by when it was spent. One row per
 * increase of an agent session's cost, or per one-shot model call, which has no session (a SQL
 * console completion, edit or fix, an Ask AI filter). In cents to the ten-thousandth: a short
 * call costs a fraction of one. Kept when its session is purged, so `agent_session_id` names no
 * row then.
 */
export const aiSpend = snakeCase.table.withRLS(
  "ai_spend",
  {
    agentSessionId: uuid(),
    cents: numeric({ mode: "number", precision: 14, scale: 4 }).notNull(),
    feature: aiFeature().notNull(),
    id: baseColumns.id,
    recordedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    index().on(table.workspaceId, table.recordedAt),
    check("ai_spend_cents_check", sql`${table.cents} > 0`),
    check(
      "ai_spend_session_check",
      sql`(${table.agentSessionId} is null) = (${oneOf(table.feature, ONE_SHOT_AI_FEATURES)})`,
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
export const tableCopies = snakeCase.table.withRLS(
  "table_copies",
  {
    ...baseColumns,
    error: text(),
    finishedAt: timestamp({ withTimezone: true }),
    fromDataSourceId: uuid().notNull(),
    mode: tableCopyMode().notNull(),
    /** Set while a bridge's computer runs it (a side of it is bridged), else null. */
    onBridge: jsonb().$type<BridgedCopy>(),
    /** Its last progress: a running copy silent for long is interrupted. */
    progressAt: timestamp({ withTimezone: true }),
    startedByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    state: tableCopyState().default("running").notNull(),
    tables: jsonb().$type<CopiedTable[]>().notNull(),
    toDataSourceId: uuid().notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    uniqueIndex().on(table.workspaceId, table.id),
    index().on(table.startedByUserId),
    foreignKey({
      columns: [table.workspaceId, table.fromDataSourceId],
      foreignColumns: [dataSources.workspaceId, dataSources.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.toDataSourceId],
      foreignColumns: [dataSources.workspaceId, dataSources.id],
    }).onDelete("cascade"),
    check(
      "table_copies_outcome_check",
      sql`(${table.state} = 'running') = (${table.finishedAt} is null) and (${table.state} = 'failed') = (${table.error} is not null)`,
    ),
  ],
);

/** An MCP server the workspace's agents may use; its headers sealed (`mcpServerSecretAad`). */
export const mcpServers = snakeCase.table.withRLS(
  "mcp_servers",
  {
    ...baseColumns,
    allowedTools: text()
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    description: text().notNull(),
    disabledAt: timestamp({ withTimezone: true }),
    headerNames: text()
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    name: text().notNull(),
    secrets: text().$type<Sealed>(),
    /** Bumped on every change of its address or headers, so an agent's open client isn't reused. */
    secretVersion: integer().default(1).notNull(),
    url: text().notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    uniqueIndex().on(table.workspaceId, table.name),
    uniqueIndex().on(table.workspaceId, table.id),
    index().on(table.createdByUserId),
  ],
);

/**
 * What a thread said, as the panel shows it (`ThreadEvent`): eve deletes an ended session's
 * history, and a thread outlives its eve sessions. Keyed by where eve recorded each event.
 */
export const threadEvents = snakeCase.table.withRLS(
  "thread_events",
  {
    agentSessionId: uuid().notNull(),
    createdAt: baseColumns.createdAt,
    eveSessionNumber: integer().notNull(),
    event: jsonb().$type<ThreadEvent>().notNull(),
    index: integer().notNull(),
    line: integer().notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    primaryKey({
      columns: [table.agentSessionId, table.eveSessionNumber, table.line, table.index],
    }),
    index().on(table.createdAt),
    foreignKey({
      columns: [table.workspaceId, table.agentSessionId],
      foreignColumns: [agentSessions.workspaceId, agentSessions.id],
    }).onDelete("cascade"),
  ],
);

/**
 * An `irreversible` call by a key, app or agent, held for a person's approval, replayed as the
 * asker. Its requester's id columns go null with the credential: `requester_label` keeps who asked.
 */
export const approvals = snakeCase.table.withRLS(
  "approvals",
  {
    ...baseColumns,
    /** Sealed, like the input: the records the call hits, by label, which are customer data. */
    affectedRecords: text().$type<Sealed>(),
    agentSessionId: uuid().references(() => agentSessions.id, {
      onDelete: "set null",
    }),
    apiKeyId: uuid().references(() => apiKeys.id, { onDelete: "set null" }),
    connectedAppId: uuid().references(() => connectedApps.id, { onDelete: "set null" }),
    decidedAt: timestamp({ withTimezone: true }),
    /** For an `allowed` run, whoever gave the allowance. */
    decidedByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    error: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    /** Sealed like `data_sources.secrets`, bound to the row: it may carry customer data. */
    input: text().$type<Sealed>().notNull(),
    /** sha256 of the input, hex: an approved replay must carry the same input. */
    inputHash: text().notNull(),
    /** What a run answered that anyone deciding may read (a count), never the answer itself. */
    outcome: text(),
    procedure: text().notNull(),
    requesterKind: credentialKind().notNull(),
    requesterLabel: text().notNull(),
    /** A connected app's scope as it asked, which may sit below the scope it was allowed. */
    requesterScope: scope(),
    /** What a run answered, sealed for the one that asked: it may carry a secret (a minted key). */
    result: text().$type<Sealed>(),
    status: approvalStatus().default("pending").notNull(),
    /** What people are shown, secrets masked. */
    summary: text().notNull(),
    /** The person our agent's session acted for. */
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    workspaceId: workspaceId(),
  },
  (table) => [
    index().on(table.workspaceId, table.status, table.createdAt),
    index().on(table.agentSessionId),
    index().on(table.apiKeyId),
    index().on(table.connectedAppId),
    index().on(table.decidedByUserId),
    index().on(table.userId),
    // WARNING: push never alters a check's body (rename it), and fails retyping an enum a check names when the enum loses a value.
    check(
      "approvals_decision_check",
      sql`(${table.status} in ('approved', 'allowed', 'rejected')) = (${table.decidedAt} is not null)`,
    ),
    check(
      "approvals_result_check",
      sql`(${table.result} is null or ${table.error} is null) and (${table.status} in ('approved', 'allowed') or (${table.result} is null and ${table.error} is null))`,
    ),
    check(
      "approvals_run_outcome_check",
      sql`${table.outcome} is null or ${table.result} is not null`,
    ),
    check(
      "approvals_requester_check",
      sql`(${table.requesterKind} = 'connected_app') = (${table.requesterScope} is not null) and (${table.requesterKind} = 'agent_session' or (${table.agentSessionId} is null and ${table.userId} is null)) and (${table.requesterKind} = 'api_key' or ${table.apiKeyId} is null) and (${table.requesterKind} = 'connected_app' or ${table.connectedAppId} is null)`,
    ),
  ],
);

/**
 * A tool an admin always allows one agent: its irreversible calls to that procedure run at once,
 * each recorded as an approval. It goes with its agent: a thread's session, a key, an app's grant.
 */
export const allowances = snakeCase.table.withRLS(
  "allowances",
  {
    ...baseColumns,
    agentSessionId: uuid(),
    apiKeyId: uuid(),
    connectedAppId: uuid(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    procedure: text().notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    unique("allowances_agent_key")
      .on(
        table.workspaceId,
        table.agentSessionId,
        table.apiKeyId,
        table.connectedAppId,
        table.procedure,
      )
      .nullsNotDistinct(),
    index().on(table.workspaceId, table.apiKeyId),
    index().on(table.workspaceId, table.connectedAppId),
    index().on(table.createdByUserId),
    foreignKey({
      columns: [table.workspaceId, table.agentSessionId],
      foreignColumns: [agentSessions.workspaceId, agentSessions.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.apiKeyId],
      foreignColumns: [apiKeys.workspaceId, apiKeys.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.connectedAppId],
      foreignColumns: [connectedApps.workspaceId, connectedApps.id],
    }).onDelete("cascade"),
    check(
      "allowances_agent_check",
      sql`num_nonnulls(${table.agentSessionId}, ${table.apiKeyId}, ${table.connectedAppId}) = 1`,
    ),
  ],
);

/**
 * The 90-day prune's predicate, and its partial index's: the two must match for the planner to use
 * the index. Kinds inlined, since drizzle-kit writes a predicate unbound.
 */
export const unclearedActivity = (columns: { kind: AnyPgColumn; payload: AnyPgColumn }) =>
  sql`${oneOf(columns.kind, CLEARED_ACTIVITY_KINDS)} and not (${columns.payload} ? 'cleared')`;

/** Written best effort after the source committed: an entry may be missing, never a change. */
export const activity = snakeCase.table.withRLS(
  "activity",
  {
    actor: jsonb().$type<Actor>().notNull(),
    /** The agent session that made the change, if one did: a job's progress counts these. */
    agentSessionId: uuid().references(() => agentSessions.id, {
      onDelete: "set null",
    }),
    createdAt: baseColumns.createdAt,
    id: baseColumns.id,
    kind: activityKind().notNull(),
    objectId: uuid(),
    payload: jsonb().$type<ActivityPayload>().notNull(),
    recordId: text(),
    revertsActivityId: uuid(),
    /** The person the change was made for; the actor may be their agent. */
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    workspaceId: workspaceId(),
  },
  (table) => [
    index().on(table.workspaceId, table.createdAt),
    index().on(table.workspaceId, table.objectId, table.recordId, table.createdAt),
    index().on(table.userId),
    index().on(table.agentSessionId),
    index("activity_uncleared_index").on(table.createdAt).where(unclearedActivity(table)),
    uniqueIndex("activity_reverts_index")
      .on(table.revertsActivityId)
      .where(sql`${table.revertsActivityId} is not null`),
    foreignKey({
      columns: [table.workspaceId, table.objectId],
      foreignColumns: [objects.workspaceId, objects.id],
    }).onDelete("cascade"),
  ],
);

/** Its type and config live in its layers (`layers`, target `view`). */
export const views = snakeCase.table.withRLS(
  "views",
  {
    ...baseColumns,
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    name: text().notNull(),
    objectId: uuid().notNull(),
    position: integer().default(0).notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    index().on(table.objectId),
    index().on(table.createdByUserId),
    uniqueIndex().on(table.workspaceId, table.id),
    foreignKey({
      columns: [table.workspaceId, table.objectId],
      foreignColumns: [objects.workspaceId, objects.id],
    }).onDelete("cascade"),
  ],
);

/**
 * A view published read-only at `/share/<token>`: its token is derived from the id with a server
 * key, never stored, and its rows are read from the source on every visit, never kept here.
 */
export const viewLinks = snakeCase.table.withRLS(
  "view_links",
  {
    ...baseColumns,
    applyFilters: boolean().default(true).notNull(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    description: text(),
    expiresAt: timestamp({ withTimezone: true }),
    name: text().notNull(),
    passwordHash: text(),
    revokedAt: timestamp({ withTimezone: true }),
    rowLimit: integer().notNull(),
    viewId: uuid().notNull(),
    workspaceId: workspaceId(),
  },
  (table) => [
    index().on(table.workspaceId, table.viewId),
    index().on(table.createdByUserId),
    check("view_links_row_limit_check", sql`${table.rowLimit} between 100 and 10000`),
    foreignKey({
      columns: [table.workspaceId, table.viewId],
      foreignColumns: [views.workspaceId, views.id],
    }).onDelete("cascade"),
  ],
);

export const pluginInstallations = snakeCase.table.withRLS(
  "plugin_installations",
  {
    createdAt: baseColumns.createdAt,
    /** Null until an admin sets it: the plugin follows its tier. Core plugins never get a value. */
    enabled: boolean(),
    pluginId: text().notNull(),
    settings: jsonb().$type<JsonObject>().default({}).notNull(),
    updatedAt: baseColumns.updatedAt,
    workspaceId: workspaceId(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.pluginId] })],
);

/** What a key (better-auth's `api_keys`) carries beyond the plugin; a key without a row is refused. */
export const apiKeyIssuances = snakeCase.table.withRLS(
  "api_key_issuances",
  {
    apiKeyId: uuid().primaryKey(),
    createdAt: baseColumns.createdAt,
    /** No FK on purpose: a creator who left and is re-invited gets a new `members.id`; the key stays dead. */
    createdByMemberId: uuid().notNull(),
    createdByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    /**
     * The key an agent made this one with: revoking it revokes this one, which expires no later and
     * goes with it.
     */
    issuedByApiKeyId: uuid(),
    /** The connected app an agent made this key with: disconnecting the app revokes this key. */
    issuedByConnectedAppId: uuid().references(() => connectedApps.id, {
      onDelete: "set null",
    }),
    issuedByName: text(),
    revokedAt: timestamp({ withTimezone: true }),
    scope: scope().notNull(),
    updatedAt: baseColumns.updatedAt,
    workspaceId: workspaceId(),
  },
  (table) => [
    index().on(table.createdByUserId),
    index().on(table.workspaceId, table.issuedByApiKeyId),
    index().on(table.issuedByConnectedAppId),
    check(
      "api_key_issuances_one_issuer_check",
      sql`${table.issuedByConnectedAppId} is null or ${table.issuedByApiKeyId} is null`,
    ),
    foreignKey({
      columns: [table.workspaceId, table.apiKeyId],
      foreignColumns: [apiKeys.workspaceId, apiKeys.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.issuedByApiKeyId],
      foreignColumns: [apiKeys.workspaceId, apiKeys.id],
    }).onDelete("cascade"),
  ],
);

export const layers = snakeCase.table.withRLS(
  "layers",
  {
    ...baseColumns,
    /** Sparse: a path it leaves out inherits the layer below. */
    entries: jsonb().$type<LayerEntries>().notNull(),
    objectId: uuid(),
    pluginId: text(),
    /** Picks which of `view_id`, `object_id`, `plugin_id` is set, and only that one. */
    targetKind: layerTargetKind().notNull(),
    /** The member whose own (Just me) layer it is; null for everyone's. */
    userId: uuid(),
    viewId: uuid(),
    workspaceId: workspaceId(),
  },
  (table) => [
    unique("layers_target_key")
      .on(
        table.workspaceId,
        table.targetKind,
        table.viewId,
        table.objectId,
        table.pluginId,
        table.userId,
      )
      .nullsNotDistinct(),
    index().on(table.workspaceId, table.viewId),
    index().on(table.workspaceId, table.objectId),
    index().on(table.workspaceId, table.userId),
    check(
      "layers_target_check",
      sql`(${table.targetKind} = 'view') = (${table.viewId} is not null) and (${table.targetKind} = 'record') = (${table.objectId} is not null) and (${table.targetKind} = 'plugin') = (${table.pluginId} is not null)`,
    ),
    foreignKey({
      columns: [table.workspaceId, table.viewId],
      foreignColumns: [views.workspaceId, views.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.objectId],
      foreignColumns: [objects.workspaceId, objects.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.userId],
      foreignColumns: [members.workspaceId, members.userId],
    }).onDelete("cascade"),
  ],
);

export const waitlist = snakeCase.table.withRLS(
  "waitlist",
  {
    ...baseColumns,
    /** When an operator let it in; null while it waits. */
    approvedAt: timestamp({ withTimezone: true }),
    approvedByUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    email: text().notNull(),
  },
  (table) => [
    uniqueIndex("waitlist_email_index").on(sql`lower(${table.email})`),
    index().on(table.approvedByUserId),
    check(
      "waitlist_approved_check",
      sql`${table.approvedByUserId} is null or ${table.approvedAt} is not null`,
    ),
  ],
);
