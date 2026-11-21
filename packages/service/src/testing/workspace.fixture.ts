import { createHash, randomUUID } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import type { SampleFieldDisplay } from "@repo/plugin-sdk/contributions/samples";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKeyIssuer, attribute } from "@repo/db/drizzle-schema";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";

import { apiKeyAuth } from "../auth/api-keys";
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
  organizationId: string;
  remove: () => Promise<void>;
  slug: string;
  userId: string;
  workspace: WorkspaceContext;
}

export const salesSchemaOf = (organizationId: string) =>
  `sales_it_${createHash("sha256").update(organizationId).digest("hex").slice(0, 16)}`;

export const dropSalesSample = async (organizationId: string) => {
  await customerAdmin().unsafe(
    `DROP SCHEMA IF EXISTS ${quoteIdent(salesSchemaOf(organizationId))} CASCADE`,
  );
};

export const createTestWorkspace = async (name = "Test User") => {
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

      const sample = await db.query.dataSource.findFirst({
        where: { organizationId, sampleBuiltAt: { isNotNull: true } },
      });

      if (sample) {
        await dropSample(organizationId);
      }

      await db.delete(organization).where(eq(organization.id, organizationId));
      await db.delete(user).where(eq(user.id, userId));
    },
    slug,
    userId,
    workspace: sessionWorkspace({ id: userId, name }, organizationId, "owner"),
  };
};

const ownerSession = async (organizationId: string) => {
  const members = await db
    .select({ id: user.id, name: user.name, role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, organizationId))
    .orderBy(asc(member.createdAt), asc(member.id));

  const owner = members.find((row) => strongestRole(row.role) === "owner");

  if (!owner) {
    throw new Error(`${organizationId} has no owner to connect the Sales sample as.`);
  }

  return sessionWorkspace(owner, organizationId, "owner");
};

/** Like `createSample`, but on a plain read-write source in the customer database: no sample server. */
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

  const { dataSource } = await createDataSource(await ownerSession(organizationId), {
    ...customerConnection(schema),
    name: "Sales",
  });

  if (dataSource.health.state !== "ok") {
    throw new Error(
      `The Sales sample's tables couldn't be read: ${JSON.stringify(dataSource.health)}`,
    );
  }

  const row = await db.query.dataSource.findFirst({ where: { id: dataSource.id } });

  if (!row) {
    throw new Error("The Sales sample's data source is gone.");
  }

  await db.transaction((tx) => applySamplePresets(tx, row, sample));

  return row;
};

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

  const synced = await syncRecorded(source);
  await applyFieldDisplays(db, source, fields);

  return synced;
};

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

export const dropSalesColumn = async (organizationId: string, table: string, column: string) => {
  const { id } = await salesField(organizationId, table, column);
  await db.delete(attribute).where(eq(attribute.id, id));
  await alterSalesSample(organizationId, `ALTER TABLE ${table} DROP COLUMN ${column}`);
};

/** A key `creator` made, acting with `role` (capped by it): no stored row. */
export const testKeyPrincipal = (
  creator: Pick<TestWorkspace, "organizationId" | "userId">,
  scope: Scope,
  role: MemberRole = "owner",
) =>
  ({
    key: {
      creatorId: creator.userId,
      creatorRole: role,
      id: "00000000-0000-4000-8000-00000000a11c",
      name: "Test key",
      organizationId: creator.organizationId,
      scope,
    },
    kind: "api_key",
  }) satisfies CredentialPrincipal;

export const testKeyWorkspace = (
  creator: Pick<TestWorkspace, "organizationId" | "userId">,
  scope: Scope,
  role: MemberRole = "owner",
) => credentialWorkspace(testKeyPrincipal(creator, scope, role));

export const addMember = async (organizationId: string, role: MemberRole, name: string = role) => {
  const userId = randomUUID();
  await db.insert(user).values({ email: `${userId}@example.com`, id: userId, name });
  await db
    .insert(member)
    .values({ createdAt: new Date(), id: randomUUID(), organizationId, role, userId });

  return userId;
};

export const setMemberRole = (organizationId: string, userId: string, role: MemberRole) =>
  db
    .update(member)
    .set({ role })
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));

export const membershipOf = async (organizationId: string, userId: string) => {
  const id = await membershipIdOf(organizationId, userId);

  if (id === null) {
    throw new Error(`${userId} is no member of ${organizationId}.`);
  }

  return id;
};

/** A key past `apiKeys.create`'s ceilings, for a test to hold one it couldn't otherwise make. */
export const insertTestKey = async (
  creator: Pick<TestWorkspace, "memberId" | "organizationId" | "userId">,
  scope: Scope,
  { name = "Script" }: { name?: string } = {},
) => {
  const created = await apiKeyAuth().api.createApiKey({
    body: { name, organizationId: creator.organizationId, userId: creator.userId },
  });

  await db.insert(apiKeyIssuer).values({
    createdBy: creator.userId,
    creatorMemberId: creator.memberId,
    keyId: created.id,
    organizationId: creator.organizationId,
    scope,
  });

  return { id: created.id, token: created.key };
};

export const closeTestPools = async () => {
  await Promise.all([closeExternalPools(), closeCustomerAdmin(), db.$client.end({ timeout: 2 })]);
};
