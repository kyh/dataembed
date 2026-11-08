/**
 * Integration-test fixtures: a throwaway user + workspace in the test database, removed (with the
 * schema its Sales data lives in, `connectSalesSample`) afterwards. Only for `*.test.ts` files
 * that run against a real Postgres.
 */
import { createHash, randomUUID } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import type { SampleFieldDisplay } from "@repo/plugin-sdk/contributions/samples";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey, attribute } from "@repo/db/drizzle-schema";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";

import { generateApiKey } from "../api-keys/api-key-auth";
import { createDataSource } from "../crm/data-sources";
import { applyFieldDisplays, applySamplePresets } from "../crm/sample-presets";
import { syncDataSource } from "../crm/table-sync";
import { randomSlugSuffix, workspaceSlug } from "../crm/workspace-slug";
import { closeExternalPools } from "../datasource/postgres/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { getPluginRegistry } from "../plugins/registry";
import { closeSampleAdmin } from "../sample/sample-database";
import { membershipIdOf } from "../workspace/membership";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { closeCustomerAdmin, customerAdmin, customerConnection } from "./customer-database";

export interface TestWorkspace {
  /** The owner's membership (`member.id`): what an API key they make records. */
  memberId: string;
  organizationId: string;
  /** Deletes the workspace (cascading to every CRM row) and drops its Sales schema. */
  remove: () => Promise<void>;
  /** The workspace's slug: its pages are at `/<slug>`, and a session's calls name it. */
  slug: string;
  userId: string;
  /** A context acting as the workspace's owner (role `owner`). */
  workspace: ReturnType<typeof createWorkspaceContext>;
}

/** The schema a workspace's Sales data is in, on the customer database. */
export const salesSchemaOf = (organizationId: string) =>
  `sales_it_${createHash("sha256").update(organizationId).digest("hex").slice(0, 16)}`;

/** Drops a workspace's Sales schema, if it has one. */
export const dropSalesSample = async (organizationId: string) => {
  await customerAdmin().unsafe(
    `DROP SCHEMA IF EXISTS ${quoteIdent(salesSchemaOf(organizationId))} CASCADE`,
  );
};

/**
 * A user and a workspace they own, bare: no data source or objects until `connectSalesSample`
 * (most suites need none).
 */
export const createTestWorkspace = async (name = "Test User"): Promise<TestWorkspace> => {
  const organizationId = randomUUID();
  const userId = randomUUID();
  const now = new Date();
  const workspaceName = `${name}'s workspace`;
  const slug = workspaceSlug(workspaceName, randomSlugSuffix());
  await db.insert(user).values({ email: `${userId}@example.com`, id: userId, name });
  await db
    .insert(organization)
    .values({ createdAt: now, id: organizationId, name: workspaceName, slug });
  const memberId = randomUUID();
  await db
    .insert(member)
    .values({ createdAt: now, id: memberId, organizationId, role: "owner", userId });
  return {
    memberId,
    organizationId,
    remove: async () => {
      await dropSalesSample(organizationId);
      await db.delete(organization).where(eq(organization.id, organizationId));
      await db.delete(user).where(eq(user.id, userId));
    },
    slug,
    userId,
    workspace: createWorkspaceContext({
      actor: { id: userId, name, type: "user" },
      organizationId,
      role: "owner",
      userId,
    }),
  };
};

/**
 * Gives a fixture's workspace the Sales sample as `dataSources.createSample` does, but on a
 * schema of the customer database connected as a plain read-write source (no sample server, no
 * role of its own): Companies, People and Deals with their records and views.
 */
export const connectSalesSample = async (organizationId: string) => {
  const sample = getPluginRegistry().samples.find(({ id }) => id === "crm-starter/sales");
  if (!sample) {
    throw new Error("No Sales sample is registered.");
  }
  const schema = salesSchemaOf(organizationId);
  await customerAdmin().begin(async (sql) => {
    await sql.unsafe(`CREATE SCHEMA ${quoteIdent(schema)}`);
    await sql.unsafe(`SET LOCAL search_path = ${quoteIdent(schema)}`);
    await sql.unsafe(sample.binding.sql);
  });
  const workspace = createWorkspaceContext({
    actor: { id: "00000000-0000-4000-8000-00000000f17e", name: "Fixture", type: "user" },
    organizationId,
    role: "owner",
  });
  const { dataSource } = await createDataSource(workspace, {
    ...customerConnection(schema),
    name: "Sales",
  });
  const row = await db.query.dataSource.findFirst({ where: { id: dataSource.id } });
  if (!row || row.status !== "ok") {
    throw new Error(`The Sales sample's tables couldn't be read: ${row?.lastError ?? "no source"}`);
  }
  await applySamplePresets(row, sample);
  return row;
};

/**
 * Changes a workspace's Sales schema (`ddl`, run on its search path) and syncs the source, as a
 * person changing their database and syncing would: a new table becomes an object, a new column
 * a field, typed from its column (`text`, `jsonb`, a `CHECK … IN` list for a select, a foreign
 * key for a reference) or as `fields` shows it (by `table.column`, as a sample's binding does).
 */
export const alterSalesSample = async (
  organizationId: string,
  ddl: string,
  fields: Readonly<Record<string, SampleFieldDisplay>> = {},
) => {
  await customerAdmin().begin(async (sql) => {
    await sql.unsafe(`SET LOCAL search_path = ${quoteIdent(salesSchemaOf(organizationId))}`);
    await sql.unsafe(ddl);
  });
  const source = await db.query.dataSource.findFirst({ where: { name: "Sales", organizationId } });
  if (!source) {
    throw new Error("The workspace has no Sales sample: connectSalesSample first.");
  }
  const synced = await syncDataSource(source);
  await applyFieldDisplays(db, source, fields);
  return synced;
};

/** A Sales column's field (by table and column name): its id, slug and label. */
export const salesField = async (organizationId: string, table: string, column: string) => {
  const object = await db.query.crmObject.findFirst({
    where: { organizationId, sourceTable: table },
  });
  const field =
    object &&
    (await db.query.attribute.findFirst({ where: { columnName: column, objectId: object.id } }));
  if (!field) {
    throw new Error(`No field for ${table}.${column} in the Sales sample.`);
  }
  return { id: field.id, label: field.label, slug: field.slug };
};

/**
 * Adds a column (`definition`: its name and type, `notes text`) to a Sales table and syncs, so it
 * is a field of the table's object, shown as `display` says when given; returns the field.
 */
export const addSalesColumn = async (
  organizationId: string,
  table: string,
  definition: string,
  display?: SampleFieldDisplay,
) => {
  const [column = ""] = definition.split(" ");
  const fields: Record<string, SampleFieldDisplay> = {};
  if (display) {
    fields[`${table}.${column}`] = display;
  }
  await alterSalesSample(organizationId, `ALTER TABLE ${table} ADD COLUMN ${definition}`, fields);
  return await salesField(organizationId, table, column);
};

/** Takes a column `addSalesColumn` added out again: its field, then the column. */
export const dropSalesColumn = async (organizationId: string, table: string, column: string) => {
  const { id } = await salesField(organizationId, table, column);
  await db.delete(attribute).where(eq(attribute.id, id));
  await alterSalesSample(organizationId, `ALTER TABLE ${table} DROP COLUMN ${column}`);
};

/** A workspace context acting as an API key with this scope (and no role: at most write). */
export const apiKeyWorkspace = (organizationId: string, scope: Scope) =>
  createWorkspaceContext({
    actor: { id: "00000000-0000-4000-8000-00000000a11c", name: "Test key", type: "api_key" },
    organizationId,
    scope,
  });

/** Adds a new person (named `name`) to a workspace with `role`; returns their user id. */
export const addMember = async (organizationId: string, role: MemberRole, name: string = role) => {
  const userId = randomUUID();
  await db.insert(user).values({ email: `${userId}@example.com`, id: userId, name });
  await db
    .insert(member)
    .values({ createdAt: new Date(), id: randomUUID(), organizationId, role, userId });
  return userId;
};

/** Sets a member's role in a workspace. */
export const setMemberRole = (organizationId: string, userId: string, role: MemberRole) =>
  db
    .update(member)
    .set({ role })
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));

/** A person's membership of a workspace (`member.id`), as an API key they make records it. */
export const membershipOf = async (organizationId: string, userId: string) => {
  const id = await membershipIdOf(organizationId, userId);
  if (id === null) {
    throw new Error(`${userId} is no member of ${organizationId}.`);
  }
  return id;
};

/**
 * Stores an API key `creator` made in their workspace, as `createApiKey` would (named "Script"
 * unless an override says otherwise): its id, and its token.
 */
export const insertTestKey = async (
  creator: Pick<TestWorkspace, "memberId" | "organizationId" | "userId">,
  scope: Scope,
  overrides: { expiresAt?: Date; name?: string; revokedAt?: Date } = {},
) => {
  const generated = generateApiKey();
  const [row] = await db
    .insert(apiKey)
    .values({
      createdBy: creator.userId,
      creatorMemberId: creator.memberId,
      hash: generated.hash,
      name: "Script",
      organizationId: creator.organizationId,
      prefix: generated.prefix,
      scopes: [scope],
      ...overrides,
    })
    .returning({ id: apiKey.id });
  if (!row) {
    throw new Error("The test key could not be stored.");
  }
  return { id: row.id, token: generated.token };
};

/** Closes every pool the suite may have opened, so the test process can exit. */
export const closeTestPools = async () => {
  await Promise.all([
    closeExternalPools(),
    closeCustomerAdmin(),
    closeSampleAdmin(),
    db.$client.end({ timeout: 2 }),
  ]);
};
