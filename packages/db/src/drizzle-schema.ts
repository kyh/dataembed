/**
 * Application schema: CRM metadata, the activity log, plugins, API keys, layers, agent sessions,
 * approvals and the waitlist. Every table but `waitlist` (people waiting for an account, in no
 * workspace yet) is keyed by `organization_id` (the workspace). References between workspace
 * tables are composite `(organization_id, <id>)` foreign keys, so a row can never point at another
 * workspace's row, except the few single-column ones that set only their own column null.
 * Customer records are never stored here: they live in the data source's tables.
 */
import type { ActivityPayload } from "@repo/contract/activity/activity-schema";
import { ACTIVITY_KINDS, CLEARED_ACTIVITY_KINDS } from "@repo/contract/activity/activity-schema";
import { AGENT_SESSION_KINDS, AGENT_SESSION_STATUSES } from "@repo/contract/agent/agent-schema";
import {
  APPROVAL_REQUESTER_KINDS,
  APPROVAL_STATUSES,
} from "@repo/contract/approval/approval-schema";
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import { ATTRIBUTE_DRIFTS } from "@repo/contract/crm/attribute-schema";
import type { Actor, JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import {
  ACCESS_MODES,
  DATA_SOURCE_STATUSES,
  DEFAULT_ACCESS_MODE,
  RELATION_KINDS,
} from "@repo/contract/data-source/data-source-schema";
import type { LayerFields } from "@repo/contract/layer/layer-schema";
import { LAYER_TARGET_KINDS } from "@repo/contract/layer/layer-schema";
import { WAITLIST_STATUSES } from "@repo/contract/waitlist/waitlist-schema";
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

export const accessModeEnum = pgEnum("access_mode", ACCESS_MODES);
export const dataSourceStatusEnum = pgEnum("data_source_status", DATA_SOURCE_STATUSES);
export const relationKindEnum = pgEnum("relation_kind", RELATION_KINDS);
export const attributeDriftEnum = pgEnum("attribute_drift", ATTRIBUTE_DRIFTS);
export const activityKindEnum = pgEnum("activity_kind", ACTIVITY_KINDS);
export const layerTargetEnum = pgEnum("layer_target", LAYER_TARGET_KINDS);
export const agentSessionKindEnum = pgEnum("agent_session_kind", AGENT_SESSION_KINDS);
export const agentSessionStatusEnum = pgEnum("agent_session_status", AGENT_SESSION_STATUSES);
export const approvalStatusEnum = pgEnum("approval_status", APPROVAL_STATUSES);
export const approvalRequesterKindEnum = pgEnum(
  "approval_requester_kind",
  APPROVAL_REQUESTER_KINDS,
);
export const waitlistStatusEnum = pgEnum("waitlist_status", WAITLIST_STATUSES);

export const dataSource = pgTable.withRLS(
  "data_source",
  {
    accessMode: accessModeEnum("access_mode").default(DEFAULT_ACCESS_MODE).notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    /**
     * Its Postgres settings (where it is and how to reach it, never a secret), parsed on every
     * read (`connectionOfStored`).
     */
    connection: jsonb("connection").$type<JsonObject>().notNull(),
    createdAt: createdAt(),
    id: uuid("id").defaultRandom().primaryKey(),
    introspectedAt: timestamp("introspected_at", { withTimezone: true }),
    lastError: text("last_error"),
    name: text("name").notNull(),
    /**
     * The name as names compare (`nameKey`: case, width and invisible characters aside): one per
     * workspace, so a reference by name finds one source.
     */
    nameKey: text("name_key").notNull(),
    organizationId: organizationId(),
    /**
     * Set on the workspace's sample database (a schema and role of dataembed's sample server,
     * `sample/*`): when it was built. Null for a database people connected.
     */
    sampleResetAt: timestamp("sample_reset_at", { withTimezone: true }),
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
     * AES-256-GCM envelope of the JSON map of its credentials (a password), bound to the row
     * (`dataSourceSecretAad`). Never projected to clients; null when there are none.
     */
    secrets: text("secrets"),
    status: dataSourceStatusEnum("status").default("ok").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("data_source_org_name_key_idx").on(table.organizationId, table.nameKey),
    uniqueIndex("data_source_org_id_idx").on(table.organizationId, table.id),
    // One sample per workspace.
    uniqueIndex("data_source_org_sample_idx")
      .on(table.organizationId)
      .where(sql`${table.sampleResetAt} IS NOT NULL`),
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
    /** `missing` once its table is gone from the source; `ok` again when it comes back. */
    drift: attributeDriftEnum("drift").default("ok").notNull(),
    icon: text("icon").default("box").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    /** Left out of the sidebar and lists to declutter them; still readable by anyone. */
    isHidden: boolean("is_hidden").default(false).notNull(),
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
    position: integer("position").default(0).notNull(),
    /** Key columns in order. Null ⇒ read-only, no record pages. */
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
    isPrimaryKey: boolean("is_primary_key").default(false).notNull(),
    isReadOnly: boolean("is_read_only").default(false).notNull(),
    label: text("label").notNull(),
    /** The label as names compare (`nameKey`): one per object, so no two fields look alike. */
    labelKey: text("label_key").notNull(),
    objectId: uuid("object_id").notNull(),
    organizationId: organizationId(),
    position: integer("position").default(0).notNull(),
    slug: text("slug").notNull(),
    /** The column's type as Postgres spells it. */
    sourceType: text("source_type").notNull(),
    /** A core field type (`text`, `select`, …): field types are core's. */
    type: text("type").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("attribute_object_slug_idx").on(table.objectId, table.slug),
    uniqueIndex("attribute_object_label_idx").on(table.objectId, table.labelKey),
    uniqueIndex("attribute_object_column_idx").on(table.objectId, table.columnName),
    uniqueIndex("attribute_org_id_idx").on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "attribute_object_fk",
    }).onDelete("cascade"),
  ],
);

/**
 * A Claude Managed Agents session: one per copilot thread or job (an AI fill, an import, a plugin
 * build). The session itself lives at Anthropic; this row is what we know of it, and whose it is.
 * A retired session is tombstoned (`deleted_at`) until Anthropic confirms its delete.
 */
export const agentSession = pgTable.withRLS(
  "agent_session",
  {
    /** Set once Anthropic made the session; null while it is starting. */
    anthropicSessionId: text("anthropic_session_id").unique(),
    budgetCents: integer("budget_cents").notNull(),
    /** A job a person cancelled: its token is refused from then on. */
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    costCents: integer("cost_cents").default(0).notNull(),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    id: uuid("id").defaultRandom().primaryKey(),
    kind: agentSessionKindEnum("kind").notNull(),
    /** The object a job works on. Single-column FK so deleting the object nulls just it. */
    objectId: uuid("object_id").references(() => crmObject.id, { onDelete: "set null" }),
    organizationId: organizationId(),
    /**
     * Who the session acts as (a person, an API key or a connected app), parsed on every read: a
     * job an external client started acts as that client.
     */
    principal: jsonb("principal").$type<JsonObject>().notNull(),
    /** A job's record count, the denominator of its progress. */
    progressTotal: integer("progress_total"),
    /** What the job was asked to do, by kind; parsed on every read. Null for a thread. */
    spec: jsonb("spec").$type<JsonObject>(),
    status: agentSessionStatusEnum("status").default("starting").notNull(),
    stopReason: text("stop_reason"),
    title: text("title").notNull(),
    updatedAt: updatedAt(),
    /** The person who started it; null once they're gone (the session is retired then). */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    /** The vault holding the session's MCP credential. */
    vaultId: text("vault_id"),
  },
  (table) => [
    index("agent_session_org_kind_idx").on(table.organizationId, table.kind, table.createdAt),
    index("agent_session_user_idx").on(table.userId),
    index("agent_session_object_idx").on(table.objectId),
  ],
);

/**
 * An irreversible write an agent asked for (`irreversible` in the procedure's access), held until
 * a person approves it (then it runs as the requester) or rejects it, or it expires. The input is
 * sealed: it may carry customer data; `summary` is what people are shown, secrets masked.
 */
export const pendingApproval = pgTable.withRLS(
  "pending_approval",
  {
    /** The session that asked, when an agent session did; null for a client's own call. */
    agentSessionId: uuid("agent_session_id").references(() => agentSession.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
    /** What running the approved write failed with; null otherwise. */
    error: text("error"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    /** AES-256-GCM envelope of the procedure's JSON input, bound to the row. */
    input: text("input").notNull(),
    /** sha256 of the input, hex: an approved replay must carry the same input. */
    inputHash: text("input_hash").notNull(),
    organizationId: organizationId(),
    /** The contract path of the write (`objects.delete`). */
    procedure: text("procedure").notNull(),
    /** The API key's, the consent's or the copilot's person's id, by `requester_kind`. */
    requesterId: text("requester_id").notNull(),
    requesterKind: approvalRequesterKindEnum("requester_kind").notNull(),
    /** The requester's name as people are shown it ("Claude Desktop", a key's name). */
    requesterLabel: text("requester_label").notNull(),
    /** The approved write's answer, as the requester gets it. */
    result: jsonb("result").$type<JsonValue>(),
    status: approvalStatusEnum("status").default("pending").notNull(),
    summary: text("summary").notNull(),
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
  ],
);

/**
 * The workspace's activity: who changed what, before → after, and notes on records
 * (`@repo/contract/activity`). Written after the change committed in its source, best effort: an
 * entry may be missing, never a change. Newest first is `created_at desc, id desc`.
 */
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
    /** Null for an entry about no object. */
    objectId: uuid("object_id"),
    organizationId: organizationId(),
    /** What the kind records (`ActivityPayload`), parsed with its kind when read. */
    payload: jsonb("payload").$type<ActivityPayload>().notNull(),
    /** Null for an entry about no record. */
    recordId: text("record_id"),
    /** The entry this one undid: each is undone at most once. */
    revertsId: uuid("reverts_id"),
    /** The person the change was made for (the actor may be their agent); null once they're gone. */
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
    // The entries the 90-day prune has yet to clear, so its batches never rescan cleared ones.
    // Inlined: drizzle-kit writes an index's predicate as is, without binding parameters.
    index("activity_uncleared_idx")
      .on(table.createdAt)
      .where(
        sql`${table.kind} in (${sql.raw(CLEARED_ACTIVITY_KINDS.map((kind) => `'${kind}'`).join(", "))}) and not (${table.payload} ? 'cleared')`,
      ),
    uniqueIndex("activity_org_id_idx").on(table.organizationId, table.id),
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

/** A saved view of an object's records. Its type and config are layered (`layer`, target view). */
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
    index("view_org_idx").on(table.organizationId),
    index("view_created_by_idx").on(table.createdBy),
    uniqueIndex("view_org_id_idx").on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.objectId],
      foreignColumns: [crmObject.organizationId, crmObject.id],
      name: "view_object_fk",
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

/**
 * One layer of a configurable surface (`@repo/contract/layer`): everyone's (`user_id` null) or one
 * member's own (Just me), of a view (`view_id`), the shell, home, an object's record page
 * (`object_id`) or a workspace plugin (`plugin_id`, its one path the manifest). `fields` is
 * sparse: a path it leaves out inherits the layer below. A layer names its view exactly when its
 * target is `view`, its object exactly when it is `record` and its plugin exactly when it is
 * `plugin`: the service enforces it, there is no CHECK.
 */
export const layer = pgTable.withRLS(
  "layer",
  {
    createdAt: createdAt(),
    fields: jsonb("fields").$type<LayerFields>().notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    objectId: uuid("object_id"),
    organizationId: organizationId(),
    pluginId: text("plugin_id"),
    target: layerTargetEnum("target").notNull(),
    updatedAt: updatedAt(),
    /** The member whose own layer it is; null for everyone's. */
    userId: text("user_id"),
    viewId: uuid("view_id"),
  },
  (table) => [
    // One layer per target and audience: NULLS NOT DISTINCT makes the null view, object and plugin
    // (a page's layout) and the null user (everyone) count as values (PostgreSQL 15+).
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
    // Removing the member (or their leaving) deletes their layers. It references the hand-added
    // `member_org_user_uidx` (drizzle-schema-auth.ts): keep that index.
    foreignKey({
      columns: [table.organizationId, table.userId],
      foreignColumns: [member.organizationId, member.userId],
      name: "layer_member_fk",
    }).onDelete("cascade"),
  ],
);

/**
 * People asking for an account while sign-up is invite-only. An operator (`OPERATOR_EMAILS`)
 * approves them; an approved email may sign up. One row per email, as emails compare (case aside).
 */
export const waitlist = pgTable.withRLS(
  "waitlist",
  {
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: text("approved_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    email: text("email").notNull(),
    id: uuid("id").defaultRandom().primaryKey(),
    status: waitlistStatusEnum("status").default("pending").notNull(),
  },
  (table) => [
    uniqueIndex("waitlist_email_idx").on(sql`lower(${table.email})`),
    index("waitlist_approved_by_idx").on(table.approvedBy),
    // Approved exactly when it says when: the list reads one and trusts the other.
    check(
      "waitlist_approved_at_check",
      sql`(${table.status} = 'approved') = (${table.approvedAt} is not null)`,
    ),
  ],
);
