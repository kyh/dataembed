import { createHash, randomUUID } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import type { SampleFieldDisplay } from "@repo/plugin-sdk/contributions/samples";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKeyIssuances, attribute } from "@repo/db/drizzle-schema";
import { members, users, workspaces } from "@repo/db/drizzle-schema-auth";

import { createWorkspaceApiKey } from "../auth/api-keys";
import { createDataSource } from "../data-source/data-sources";
import { applyFieldDisplays, applySamplePresets } from "../sample/sample-presets";
import { syncRecorded } from "../data-source/table-sync";
import { randomSlugSuffix, workspaceSlug } from "../workspace/workspace-slug";
import { closeExternalPools } from "../postgres/pool-cache";
import { quoteIdent } from "../postgres/sql";
import { getPluginRegistry } from "../plugin/registry";
import { dropSample } from "../sample/sample-database";
import type { CredentialPrincipal } from "../orpc-context";
import { membershipIdOf } from "../workspace/membership";
import type { WorkspaceContext } from "../workspace/workspace-context";
import {
  credentialWorkspace,
  sessionWorkspace,
  strongestRole,
} from "../workspace/workspace-context";
import { closeCustomerAdmin, customerAdmin, customerConnection } from "./customer-database";

export interface TestWorkspace {
  memberId: string;
  workspaceId: string;
  remove: () => Promise<void>;
  slug: string;
  userId: string;
  workspace: WorkspaceContext;
}

export const salesSchemaOf = (workspaceId: string) =>
  `sales_it_${createHash("sha256").update(workspaceId).digest("hex").slice(0, 16)}`;

export const dropSalesSample = async (workspaceId: string) => {
  await customerAdmin().unsafe(
    `DROP SCHEMA IF EXISTS ${quoteIdent(salesSchemaOf(workspaceId))} CASCADE`,
  );
};

export const createTestWorkspace = async (name = "Test User") => {
  const workspaceId = randomUUID();
  const userId = randomUUID();
  const now = new Date();
  const workspaceName = `${name}'s workspace`;
  const slug = workspaceSlug(workspaceName, randomSlugSuffix());
  await db.insert(users).values({ email: `${userId}@example.com`, id: userId, name });
  await db
    .insert(workspaces)
    .values({ createdAt: now, id: workspaceId, name: workspaceName, slug });
  const memberId = randomUUID();
  await db
    .insert(members)
    .values({ createdAt: now, id: memberId, role: "owner", userId, workspaceId });

  return {
    memberId,
    remove: async () => {
      await dropSalesSample(workspaceId);

      const sample = await db.query.dataSources.findFirst({
        where: { sampleBuiltAt: { isNotNull: true }, workspaceId },
      });

      if (sample) {
        await dropSample(workspaceId);
      }

      await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
      await db.delete(users).where(eq(users.id, userId));
    },
    slug,
    userId,
    workspace: sessionWorkspace({ id: userId, name }, workspaceId, "owner"),
    workspaceId,
  };
};

const ownerSession = async (workspaceId: string) => {
  const roster = await db
    .select({ id: users.id, name: users.name, role: members.role })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.workspaceId, workspaceId))
    .orderBy(asc(members.createdAt), asc(members.id));

  const owner = roster.find((row) => strongestRole(row.role) === "owner");

  if (!owner) {
    throw new Error(`${workspaceId} has no owner to connect the Sales sample as.`);
  }

  return sessionWorkspace(owner, workspaceId, "owner");
};

/** Like `createSample`, but on a plain read-write source in the customer database: no sample server. */
export const connectSalesSample = async (workspaceId: string) => {
  const sample = getPluginRegistry().samples.find(({ id }) => id === "crm-starter/sales");

  if (!sample) {
    throw new Error("No Sales sample is registered.");
  }

  const schema = salesSchemaOf(workspaceId);
  await customerAdmin().begin(async (sql) => {
    await sql.unsafe(`CREATE SCHEMA ${quoteIdent(schema)}`);
    await sql.unsafe(`SET LOCAL search_path = ${quoteIdent(schema)}`);
    await sql.unsafe(sample.binding.sql);
  });

  const { dataSource } = await createDataSource(await ownerSession(workspaceId), {
    ...customerConnection(schema),
    name: "Sales",
  });

  if (dataSource.health.state !== "ok") {
    throw new Error(
      `The Sales sample's tables couldn't be read: ${JSON.stringify(dataSource.health)}`,
    );
  }

  const row = await db.query.dataSources.findFirst({ where: { id: dataSource.id } });

  if (!row) {
    throw new Error("The Sales sample's data source is gone.");
  }

  await db.transaction((tx) => applySamplePresets(tx, row, sample));

  return row;
};

export const alterSalesSample = async (
  workspaceId: string,
  ddl: string,
  fields: Readonly<Record<string, SampleFieldDisplay>> = {},
) => {
  await customerAdmin().begin(async (sql) => {
    await sql.unsafe(`SET LOCAL search_path = ${quoteIdent(salesSchemaOf(workspaceId))}`);
    await sql.unsafe(ddl);
  });
  const source = await db.query.dataSources.findFirst({ where: { name: "Sales", workspaceId } });

  if (!source) {
    throw new Error("The workspace has no Sales sample: connectSalesSample first.");
  }

  const synced = await syncRecorded(source);
  await applyFieldDisplays(db, source, fields);

  return synced;
};

export const salesField = async (workspaceId: string, table: string, column: string) => {
  const object = await db.query.objects.findFirst({
    where: { sourceTable: table, workspaceId },
  });

  const field =
    object &&
    (await db.query.attribute.findFirst({ where: { columnName: column, objectId: object.id } }));

  if (!field) {
    throw new Error(`No field for ${table}.${column} in the Sales sample.`);
  }

  return { id: field.id, label: field.label, slug: field.slug };
};

export const addSalesColumn = async (
  workspaceId: string,
  table: string,
  definition: string,
  display?: SampleFieldDisplay,
) => {
  const [column = ""] = definition.split(" ");
  const fields: Record<string, SampleFieldDisplay> = {};

  if (display) {
    fields[`${table}.${column}`] = display;
  }

  await alterSalesSample(workspaceId, `ALTER TABLE ${table} ADD COLUMN ${definition}`, fields);

  return await salesField(workspaceId, table, column);
};

export const dropSalesColumn = async (workspaceId: string, table: string, column: string) => {
  const { id } = await salesField(workspaceId, table, column);
  await db.delete(attribute).where(eq(attribute.id, id));
  await alterSalesSample(workspaceId, `ALTER TABLE ${table} DROP COLUMN ${column}`);
};

/** A key `creator` made, acting with `role` (capped by it): no stored row. */
export const testKeyPrincipal = (
  creator: Pick<TestWorkspace, "workspaceId" | "userId">,
  scope: Scope,
  role: MemberRole = "owner",
) =>
  ({
    key: {
      creatorId: creator.userId,
      creatorRole: role,
      id: "00000000-0000-4000-8000-00000000a11c",
      name: "Test key",
      scope,
      workspaceId: creator.workspaceId,
    },
    kind: "api_key",
  }) satisfies CredentialPrincipal;

export const testKeyWorkspace = (
  creator: Pick<TestWorkspace, "workspaceId" | "userId">,
  scope: Scope,
  role: MemberRole = "owner",
) => credentialWorkspace(testKeyPrincipal(creator, scope, role));

export const addMember = async (workspaceId: string, role: MemberRole, name: string = role) => {
  const userId = randomUUID();
  await db.insert(users).values({ email: `${userId}@example.com`, id: userId, name });
  await db
    .insert(members)
    .values({ createdAt: new Date(), id: randomUUID(), role, userId, workspaceId });

  return userId;
};

export const setMemberRole = (workspaceId: string, userId: string, role: MemberRole) =>
  db
    .update(members)
    .set({ role })
    .where(and(eq(members.workspaceId, workspaceId), eq(members.userId, userId)));

export const membershipOf = async (workspaceId: string, userId: string) => {
  const id = await membershipIdOf(workspaceId, userId);

  if (id === null) {
    throw new Error(`${userId} is no member of ${workspaceId}.`);
  }

  return id;
};

/** A key past `apiKeys.create`'s ceilings, for a test to hold one it couldn't otherwise make. */
export const insertTestKey = async (
  creator: Pick<TestWorkspace, "memberId" | "workspaceId" | "userId">,
  scope: Scope,
  { name = "Script" }: { name?: string } = {},
) => {
  const created = await createWorkspaceApiKey({
    name,
    userId: creator.userId,
    workspaceId: creator.workspaceId,
  });

  await db.insert(apiKeyIssuances).values({
    apiKeyId: created.id,
    createdBy: creator.userId,
    creatorMemberId: creator.memberId,
    scope,
    workspaceId: creator.workspaceId,
  });

  return { id: created.id, token: created.key };
};

export const closeTestPools = async () => {
  await Promise.all([closeExternalPools(), closeCustomerAdmin(), db.$client.end({ timeout: 2 })]);
};
