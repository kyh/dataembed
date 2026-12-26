import { createHash, randomUUID } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { WorkspaceDocument } from "@repo/contract/workspace/workspace-document";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKeyIssuances, fields as fieldTable } from "@repo/db/drizzle-schema";
import { members, users, workspaces } from "@repo/db/drizzle-schema-auth";

import { createWorkspaceApiKey } from "../auth/api-key-plugin.ts";
import { connectDataSource } from "../data-source/data-sources.ts";
import { syncRecorded } from "../data-source/table-sync.ts";
import { dropDemo } from "../demo/demo-database.ts";
import { installTemplateOn } from "../demo/demo-template.ts";
import { updateField } from "../field/fields.ts";
import type { CredentialPrincipal } from "../orpc-context.ts";
import { closeSourcePools } from "../postgres/pool-cache.ts";
import { quoteIdent } from "../postgres/sql.ts";
import { membershipIdOf } from "../workspace/membership.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import {
  credentialWorkspace,
  sessionWorkspace,
  setupWorkspace,
} from "../workspace/workspace-context.ts";
import { randomSlugSuffix, workspaceSlug } from "../workspace/workspace-slug.ts";
import { SQL as SALES } from "./sales-demo/sql.ts";
import salesTemplate from "./sales-demo/template.json" with { type: "json" };
import { closeSourceAdmin, sourceAdmin, sourceConnection } from "./source-database.ts";

export interface TestWorkspace {
  memberId: string;
  workspaceId: string;
  remove: () => Promise<void>;
  slug: string;
  userId: string;
  workspace: WorkspaceContext;
}

type FieldDisplay = Omit<NonNullable<WorkspaceDocument["fields"]>[number], "field" | "object">;

export const salesSchemaOf = (workspaceId: string) =>
  `sales_it_${createHash("sha256").update(workspaceId).digest("hex").slice(0, 16)}`;

export const dropSalesDemo = async (workspaceId: string) => {
  await sourceAdmin().unsafe(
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
      await dropSalesDemo(workspaceId);

      const demo = await db.query.dataSources.findFirst({
        where: { demoBuiltAt: { isNotNull: true }, workspaceId },
      });

      const [schema] = demo?.schemas ?? [];

      if (schema !== undefined) {
        await dropDemo(schema);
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

  const owner = roster.find((row) => row.role === "owner");

  if (!owner) {
    throw new Error(`${workspaceId} has no owner to connect the Sales demo as.`);
  }

  return sessionWorkspace(owner, workspaceId, "owner");
};

/**
 * The tests' own made-up sales data, with its template, on a plain read-write source in the
 * customer database: small, and free to change without a demo changing.
 */
export const connectSalesDemo = async (workspaceId: string) => {
  const schema = salesSchemaOf(workspaceId);
  await sourceAdmin().begin(async (sql) => {
    await sql.unsafe(`CREATE SCHEMA ${quoteIdent(schema)}`);
    await sql.unsafe(`SET LOCAL search_path = ${quoteIdent(schema)}`);
    await sql.unsafe(SALES);
  });

  const { dataSource } = await connectDataSource(await ownerSession(workspaceId), {
    ...sourceConnection(schema),
    name: "Sales",
  });

  if (dataSource.health.state !== "ok") {
    throw new Error(
      `The Sales demo's tables couldn't be read: ${JSON.stringify(dataSource.health)}`,
    );
  }

  const row = await db.query.dataSources.findFirst({ where: { id: dataSource.id } });

  if (!row) {
    throw new Error("The Sales demo's data source is gone.");
  }

  await db.transaction(async (tx) => {
    await installTemplateOn(tx, row, {
      bindings: salesTemplate.bindings,
      document: jsonObjectSchema.parse(salesTemplate.document),
    });
  });

  return row;
};

export const alterSalesDemo = async (
  workspaceId: string,
  ddl: string,
  fields: Readonly<Record<string, FieldDisplay>> = {},
) => {
  await sourceAdmin().begin(async (sql) => {
    await sql.unsafe(`SET LOCAL search_path = ${quoteIdent(salesSchemaOf(workspaceId))}`);
    await sql.unsafe(ddl);
  });
  const source = await db.query.dataSources.findFirst({ where: { name: "Sales", workspaceId } });

  if (!source) {
    throw new Error("The workspace has no Sales demo: connectSalesDemo first.");
  }

  const synced = await syncRecorded(source);

  const displays = await Promise.all(
    Object.entries(fields).map(async ([key, display]) => {
      const [table = "", column = ""] = key.split(".");
      const field = await salesField(workspaceId, table, column);

      const object = await db.query.objects.findFirst({
        where: { sourceTable: table, workspaceId },
      });

      return { ...display, field: field.id, object: object?.id ?? table };
    }),
  );

  await runInOrder(
    displays,
    async (display) => await updateField(setupWorkspace(workspaceId), display),
  );

  return synced;
};

export const salesField = async (workspaceId: string, table: string, column: string) => {
  const object = await db.query.objects.findFirst({
    where: { sourceTable: table, workspaceId },
  });

  const field =
    object &&
    (await db.query.fields.findFirst({ where: { objectId: object.id, sourceColumn: column } }));

  if (!field) {
    throw new Error(`No field for ${table}.${column} in the Sales demo.`);
  }

  return { id: field.id, label: field.label, slug: field.slug };
};

export const addSalesColumn = async (
  workspaceId: string,
  table: string,
  definition: string,
  display?: FieldDisplay,
) => {
  const [column = ""] = definition.split(" ");
  const fields: Record<string, FieldDisplay> = {};

  if (display) {
    fields[`${table}.${column}`] = display;
  }

  await alterSalesDemo(workspaceId, `ALTER TABLE ${table} ADD COLUMN ${definition}`, fields);

  return await salesField(workspaceId, table, column);
};

export const dropSalesColumn = async (workspaceId: string, table: string, column: string) => {
  const { id } = await salesField(workspaceId, table, column);
  await db.delete(fieldTable).where(eq(fieldTable.id, id));
  await alterSalesDemo(workspaceId, `ALTER TABLE ${table} DROP COLUMN ${column}`);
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
    createdByUserId: creator.userId,
    createdByMemberId: creator.memberId,
    scope,
    workspaceId: creator.workspaceId,
  });

  return { id: created.id, token: created.key };
};

export const closeTestPools = async () => {
  await Promise.all([closeSourcePools(), closeSourceAdmin(), db.$client.end({ timeout: 2 })]);
};
