import { SCOPES } from "@repo/contract/access";
import type { ActivityPayload } from "@repo/contract/activity/activity-schema";
import { ACTIVITY_KINDS, CLEARED_ACTIVITY_KINDS } from "@repo/contract/activity/activity-schema";
import {
  AGENT_SESSION_ENDINGS,
  AGENT_SESSION_KINDS,
  AGENT_SESSION_STATUSES,
} from "@repo/contract/agent/agent-schema";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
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
import type { LayerEntries } from "@repo/contract/layer/layer-schema";
import { LAYER_TARGET_KINDS } from "@repo/contract/layer/layer-schema";
import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { apikey, member, oauthConsent, organization, user } from "./drizzle-schema-auth";

/** The unique indexes on a name: a write that breaks one is answered as the name being taken. */
export const NAME_INDEXES = {
  dataSource: "data_source_org_name_key_idx",
  field: "attribute_object_label_idx",
  object: "object_org_name_idx",
} as const;

/** One sample per workspace: an insert that breaks it lost a race to another build. */
export const SAMPLE_INDEX = "data_source_org_sample_idx";

const organizationId = () =>
  text()
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });

const createdAt = () => timestamp({ withTimezone: true }).defaultNow().notNull();

const updatedAt = () =>
  timestamp({ withTimezone: true })
    .defaultNow()
    .$onUpdate(() => sql`now()`)
    .notNull();

export const accessModeEnum = pgEnum("access_mode", ACCESS_MODES);
export const connectionErrorKindEnum = pgEnum("connection_error_kind", CONNECTION_ERROR_KINDS);
export const relationKindEnum = pgEnum("relation_kind", RELATION_KINDS);
export const attributeDriftEnum = pgEnum("attribute_drift", ATTRIBUTE_DRIFTS);
export const activityKindEnum = pgEnum("activity_kind", ACTIVITY_KINDS);
export const layerTargetEnum = pgEnum("layer_target", LAYER_TARGET_KINDS);
export const agentSessionKindEnum = pgEnum("agent_session_kind", AGENT_SESSION_KINDS);
export const agentSessionStatusEnum = pgEnum("agent_session_status", AGENT_SESSION_STATUSES);
export const agentSessionEndingEnum = pgEnum("agent_session_ending", AGENT_SESSION_ENDINGS);
export const approvalStatusEnum = pgEnum("approval_status", STORED_APPROVAL_STATUSES);

export const approvalRequesterKindEnum = pgEnum(
  "approval_requester_kind",
  APPROVAL_REQUESTER_KINDS,
);

export const accessScopeEnum = pgEnum("access_scope", SCOPES);

export const dataSource = snakeCase.table.withRLS(
  "data_source",
  {
    accessMode: accessModeEnum().default(DEFAULT_ACCESS_MODE).notNull(),
    checkedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    /** Never a secret; parsed on every read (`connectionOfStored`). */
    connection: jsonb().$type<JsonObject>().notNull(),
    /** Why the last connection check failed, client-safe; a committed sync clears it. */
    connectionError: text(),
    connectionErrorKind: connectionErrorKindEnum(),
    createdAt: createdAt(),
    id: uuid().defaultRandom().primaryKey(),
    /** When the last sync that committed started. */
    introspectedAt: timestamp({ withTimezone: true }),
    name: text().notNull(),
    nameKey: text().notNull(),
    organizationId: organizationId(),
    /** When the sample was built; null for a database people connected. */
    sampleBuiltAt: timestamp({ withTimezone: true }),
    schemas: text()
      .array()
      .default(sql`'{public}'::text[]`)
      .notNull(),
    /** Bumped on every connection change and part of the pool cache key, so no edit reuses a pool. */
    secretVersion: integer().default(1).notNull(),
    /** Its credentials, sealed by `crypto/secret-box.ts` and bound to the row (`dataSourceSecretAad`). */
    secrets: text(),
    /** The sync under way: the background-sync lease, cleared by its outcome. */
    syncClaimedAt: timestamp({ withTimezone: true }),
    /** Why the last sync failed, client-safe. */
    syncError: text(),
    syncFailedAt: timestamp({ withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex(NAME_INDEXES.dataSource).on(table.organizationId, table.nameKey),
    uniqueIndex("data_source_org_id_idx").on(table.organizationId, table.id),
    uniqueIndex(SAMPLE_INDEX)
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
  ],
);

const labelAttributeColumn: () => AnyPgColumn = () => attribute.id;

export const crmObject = snakeCase.table.withRLS(
  "object",
  {
    approxRows: bigint({ mode: "number" }),
    canDelete: boolean().default(false).notNull(),
    canInsert: boolean().default(false).notNull(),
    canUpdate: boolean().default(false).notNull(),
    createdAt: createdAt(),
    dataSourceId: uuid().notNull(),
    description: text(),
    drift: attributeDriftEnum().default("ok").notNull(),
    icon: text().default("box").notNull(),
    id: uuid().defaultRandom().primaryKey(),
    /** Left out of the sidebar and lists to declutter them; still readable by anyone. */
    isHidden: boolean().default(false).notNull(),
    labelAttributeId: uuid().references(labelAttributeColumn, {
      onDelete: "set null",
    }),
    labelPlural: text().notNull(),
    labelSingular: text().notNull(),
    nameKey: text().notNull(),
    organizationId: organizationId(),
    position: integer().default(0).notNull(),
    /**
     * Key columns in order, never empty (`object_primary_key_check`): null while keyless. Written
     * at insert, then only by `designateKey`, keyless to keyed (`objects.setKey`, or a sync that
     * finds the table keyed); read as `KeyColumns` through `toKeyColumns`.
     */
    primaryKey: text().array(),
    relationKind: relationKindEnum().notNull(),
    slug: text().notNull(),
    sourceSchema: text().notNull(),
    sourceTable: text().notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("object_org_slug_idx").on(table.organizationId, table.slug),
    uniqueIndex(NAME_INDEXES.object).on(table.organizationId, table.nameKey),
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

export const attribute = snakeCase.table.withRLS(
  "attribute",
  {
    columnName: text().notNull(),
    config: jsonb().$type<AttributeConfig>().default({}).notNull(),
    createdAt: createdAt(),
    description: text(),
    drift: attributeDriftEnum().default("ok").notNull(),
    hasDefault: boolean().default(false).notNull(),
    id: uuid().defaultRandom().primaryKey(),
    isArray: boolean().default(false).notNull(),
    isHidden: boolean().default(false).notNull(),
    isNullable: boolean().default(true).notNull(),
    isReadOnly: boolean().default(false).notNull(),
    label: text().notNull(),
    labelKey: text().notNull(),
    objectId: uuid().notNull(),
    organizationId: organizationId(),
    position: integer().default(0).notNull(),
    slug: text().notNull(),
    sourceType: text().notNull(),
    /** A core field type (`text`, `select`, …): field types are core's. */
    type: text().notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("attribute_object_slug_idx").on(table.objectId, table.slug),
    uniqueIndex(NAME_INDEXES.field).on(table.objectId, table.labelKey),
    uniqueIndex("attribute_object_column_idx").on(table.objectId, table.columnName),
    index("attribute_org_object_idx").on(table.organizationId, table.objectId),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "attribute_object_fk",
    }).onDelete("cascade"),
  ],
);

/**
 * An agent session (a thread or a job), run by one eve session at a time (a thread may outlive
 * several), tombstoned (`deleted_at`) until its eve session is ended.
 */
export const agentSession = snakeCase.table.withRLS(
  "agent_session",
  {
    budgetCents: integer().notNull(),
    /** A job a person cancelled: its tools are refused from then on. */
    cancelRequestedAt: timestamp({ withTimezone: true }),
    /**
     * What each copy `fan_out` runs has cost so far, by its eve session id: counted against the
     * budget beside `costCents` until the eve session's own cost includes theirs.
     */
    copyCostCents: jsonb().$type<Record<string, number>>().default({}).notNull(),
    costCents: integer().default(0).notNull(),
    createdAt: createdAt(),
    deletedAt: timestamp({ withTimezone: true }),
    endedAt: timestamp({ withTimezone: true }),
    /** What the eve session it runs now has cost so far, counted in `costCents`. */
    eveSessionCostCents: integer().default(0).notNull(),
    /** The eve session it runs on: a thread's next message starts another once this one ended. */
    eveSessionId: text().unique(),
    /** Which of its eve sessions it runs now, or starts next: a thread's events order by it. */
    eveSessionNumber: integer().default(1).notNull(),
    /** When the eve session it runs now began: a thread's next one starts once it's a week old. */
    eveSessionStartedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    id: uuid().defaultRandom().primaryKey(),
    kind: agentSessionKindEnum().notNull(),
    objectId: uuid().references(() => crmObject.id, { onDelete: "set null" }),
    organizationId: organizationId(),
    /** Parsed on every read: a job an external client started acts as that client. */
    principal: jsonb().$type<JsonObject>().notNull(),
    progressTotal: integer(),
    /** Written only by `agent/session-state.ts`, read through its `phaseOf`. */
    status: agentSessionStatusEnum().default("starting").notNull(),
    stopReason: agentSessionEndingEnum(),
    title: text().notNull(),
    updatedAt: updatedAt(),
    userId: text().references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    index("agent_session_org_kind_idx").on(table.organizationId, table.kind, table.createdAt),
    index("agent_session_user_idx").on(table.userId),
    index("agent_session_object_idx").on(table.objectId),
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
 * What a thread said, as the panel shows it (`ThreadEvent`): eve deletes an ended session's
 * history, and a thread outlives its eve sessions. Keyed by where eve recorded each event.
 */
export const threadEvent = snakeCase.table.withRLS(
  "thread_event",
  {
    agentSessionId: uuid().notNull(),
    createdAt: createdAt(),
    eveSessionNumber: integer().notNull(),
    event: jsonb().$type<ThreadEvent>().notNull(),
    index: integer().notNull(),
    line: integer().notNull(),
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
export const pendingApproval = snakeCase.table.withRLS(
  "pending_approval",
  {
    agentSessionId: uuid().references(() => agentSession.id, {
      onDelete: "set null",
    }),
    /** It ran at once under an allowance, never waiting: `decided_by` gave the allowance. */
    byAllowance: boolean().default(false).notNull(),
    createdAt: createdAt(),
    decidedAt: timestamp({ withTimezone: true }),
    decidedBy: text().references(() => user.id, { onDelete: "set null" }),
    error: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    id: uuid().defaultRandom().primaryKey(),
    /** Sealed like `data_source.secrets`, bound to the row: it may carry customer data. */
    input: text().notNull(),
    /** sha256 of the input, hex: an approved replay must carry the same input. */
    inputHash: text().notNull(),
    organizationId: organizationId(),
    /** What a run answered that anyone deciding may read (a count), never the answer itself. */
    outcome: text(),
    procedure: text().notNull(),
    requesterId: text().notNull(),
    requesterKind: approvalRequesterKindEnum().notNull(),
    requesterLabel: text().notNull(),
    /** A connected app's scope as it asked, which its token can hold below its consent's. */
    requesterScope: accessScopeEnum(),
    result: jsonb().$type<JsonValue>(),
    status: approvalStatusEnum().default("pending").notNull(),
    /** What people are shown, secrets masked. */
    summary: text().notNull(),
    /** Sealed, like the input: the records the call hits, by label, which are customer data. */
    targets: text(),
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
export const approvalAllowance = snakeCase.table.withRLS(
  "approval_allowance",
  {
    agentSessionId: uuid(),
    apiKeyId: text(),
    createdAt: createdAt(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    id: uuid().defaultRandom().primaryKey(),
    oauthConsentId: text(),
    organizationId: organizationId(),
    procedure: text().notNull(),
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
export const activity = snakeCase.table.withRLS(
  "activity",
  {
    actor: jsonb().$type<Actor>().notNull(),
    /** The agent session that made the change, if one did: a job's progress counts these. */
    agentSessionId: uuid().references(() => agentSession.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    id: uuid().defaultRandom().primaryKey(),
    kind: activityKindEnum().notNull(),
    objectId: uuid(),
    organizationId: organizationId(),
    payload: jsonb().$type<ActivityPayload>().notNull(),
    recordId: text(),
    revertsId: uuid(),
    /** The person the change was made for; the actor may be their agent. */
    userId: text().references(() => user.id, { onDelete: "set null" }),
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
export const view = snakeCase.table.withRLS(
  "view",
  {
    createdAt: createdAt(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    id: uuid().defaultRandom().primaryKey(),
    name: text().notNull(),
    objectId: uuid().notNull(),
    organizationId: organizationId(),
    position: integer().default(0).notNull(),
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

export const pluginInstallation = snakeCase.table.withRLS(
  "plugin_installation",
  {
    createdAt: createdAt(),
    /** Null until an admin sets it: the plugin follows its tier. Core plugins never get a value. */
    enabled: boolean(),
    organizationId: organizationId(),
    pluginId: text().notNull(),
    settings: jsonb().$type<JsonObject>().default({}).notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.pluginId] })],
);

/** What a workspace's admins chose for its agents; without a row, every default. */
export const aiSettings = snakeCase.table.withRLS("ai_settings", {
  /** An AI Gateway model id; null runs the deployment's default. */
  model: text(),
  organizationId: organizationId().primaryKey(),
  updatedAt: updatedAt(),
});

/** What a key (better-auth's `apikey`) carries beyond the plugin; a key without a row is refused. */
export const apiKeyIssuer = snakeCase.table.withRLS(
  "api_key_issuer",
  {
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    /** No FK on purpose: a creator who left and is re-invited gets a new `member.id`; the key stays dead. */
    creatorMemberId: text().notNull(),
    /** The OAuth grant an agent made this key with: revoking the grant revokes this key. */
    issuedByConsentId: text().references(() => oauthConsent.id, {
      onDelete: "set null",
    }),
    /**
     * The key an agent made this one with: revoking it revokes this one, which expires no later and
     * goes with it.
     */
    issuedByKeyId: text(),
    issuedByName: text(),
    keyId: text().primaryKey(),
    organizationId: organizationId(),
    revokedAt: timestamp({ withTimezone: true }),
    scope: accessScopeEnum().notNull(),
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

export const layer = snakeCase.table.withRLS(
  "layer",
  {
    createdAt: createdAt(),
    /** Sparse: a path it leaves out inherits the layer below. */
    entries: jsonb().$type<LayerEntries>().notNull(),
    id: uuid().defaultRandom().primaryKey(),
    objectId: uuid(),
    organizationId: organizationId(),
    pluginId: text(),
    /** Picks which of `view_id`, `object_id`, `plugin_id` is set, and only that one. */
    target: layerTargetEnum().notNull(),
    updatedAt: updatedAt(),
    /** The member whose own (Just me) layer it is; null for everyone's. */
    userId: text(),
    viewId: uuid(),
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

export const waitlist = snakeCase.table.withRLS(
  "waitlist",
  {
    /** When an operator let it in; null while it waits. */
    approvedAt: timestamp({ withTimezone: true }),
    approvedBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    email: text().notNull(),
    id: uuid().defaultRandom().primaryKey(),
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
