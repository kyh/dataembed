/**
 * Application schema: CRM metadata, the activity log, plugins, API keys and page layouts. Every
 * table is keyed by `organization_id` (the workspace). References between workspace tables are
 * composite `(organization_id, <id>)` foreign keys, so a row can never point at another
 * workspace's row. Customer records are never stored here: they live in the data source's tables.
 */
import type { ActivityPayload } from "@repo/contract/activity/activity-schema";
import { ACTIVITY_KINDS } from "@repo/contract/activity/activity-schema";
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import { ATTRIBUTE_DRIFTS } from "@repo/contract/crm/attribute-schema";
import type { Actor, JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import type { ViewConfig, ViewSaveTurn } from "@repo/contract/crm/view-schema";
import {
  ACCESS_MODES,
  DATA_SOURCE_STATUSES,
  RELATION_KINDS,
} from "@repo/contract/data-source/data-source-schema";
import { DATA_SOURCE_KIND_IDS } from "@repo/contract/data-source/kinds";
import type { LayoutChange, LayoutDoc } from "@repo/contract/layout/layout-schema";
import { OBJECT_ORIGINS } from "@repo/contract/object/object-schema";
import { LAYOUT_SURFACES } from "@repo/contract/plugin/slots";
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
export const attributeDriftEnum = pgEnum("attribute_drift", ATTRIBUTE_DRIFTS);
export const activityKindEnum = pgEnum("activity_kind", ACTIVITY_KINDS);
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
    id: uuid("id").defaultRandom().primaryKey(),
    isArray: boolean("is_array").default(false).notNull(),
    isHidden: boolean("is_hidden").default(false).notNull(),
    isNullable: boolean("is_nullable").default(true).notNull(),
    isPrimaryKey: boolean("is_primary_key").default(false).notNull(),
    isReadOnly: boolean("is_read_only").default(false).notNull(),
    /** A managed table's own columns (id, created_at, updated_at): not deletable. */
    isSystem: boolean("is_system").default(false).notNull(),
    label: text("label").notNull(),
    /** The label as names compare (`nameKey`): one per object, so no two fields look alike. */
    labelKey: text("label_key").notNull(),
    objectId: uuid("object_id").notNull(),
    organizationId: organizationId(),
    position: integer("position").default(0).notNull(),
    slug: text("slug").notNull(),
    /** The column's type as its source's kind spells it. */
    sourceType: text("source_type").notNull(),
    /** Core type (`text`, `select`, …) or a plugin type (`<pluginId>/<type>`). */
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
 * The workspace's activity: who changed what, before → after, and notes on records
 * (`@repo/contract/activity`). Written after the change committed in its source, best effort: an
 * entry may be missing, never a change. Newest first is `created_at desc, id desc`.
 */
export const activity = pgTable.withRLS(
  "activity",
  {
    actor: jsonb("actor").$type<Actor>().notNull(),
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
