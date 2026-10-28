/**
 * Workspace bootstrap: on first use a workspace gets its managed data source (a `ws_…` schema in
 * our database) with People, Companies and Deals as real tables, their default views, plugin
 * installations, AI settings and a few sample records.
 *
 * Idempotent and safe under concurrency: a workspace with a managed source is done; otherwise
 * the work runs in one metadata transaction holding a per-workspace advisory lock, re-checking
 * after taking it. Managed DDL is idempotent and bootstrap adopts tables and columns that already
 * exist, so a rolled-back attempt leaves nothing a retry trips over. Sample rows are inserted
 * after commit, once.
 */
import type { SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { aiSettings, dataSource } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { managedSchemaName } from "../datasource/managed/schema-manager";
import { env } from "../env";
import { installDefaultPlugins } from "../plugins/installations";
import type { DbExecutor, DbTransaction } from "./db-executor";
import type { DataSourceRow } from "./dto";
import { toClientError } from "./errors";
import type { ManagedAttributeSpec } from "./managed-objects";
import { createManagedObject, schemaManager } from "./managed-objects";
import { loadObjectSchema } from "./metadata";
import type { SeedObjects } from "./sample-data";
import { seedSampleData } from "./sample-data";

const LOCK_PREFIX = "dataembed:bootstrap:";
const MANAGED_SOURCE_NAME = "Workspace database";

const option = (value: string, label: string, color: SelectOptionColor) => ({
  color,
  label,
  value,
});

const COMPANY_ATTRIBUTES: ManagedAttributeSpec[] = [
  { isLabel: true, label: "Name", slug: "name", type: "text" },
  { label: "Domain", slug: "domain", type: "url" },
  { label: "Description", slug: "description", type: "long_text" },
  {
    config: {
      options: [
        option("software", "Software", "blue"),
        option("financial_services", "Financial services", "green"),
        option("manufacturing", "Manufacturing", "orange"),
        option("healthcare", "Healthcare", "red"),
        option("retail", "Retail", "purple"),
      ],
    },
    label: "Industry",
    slug: "industry",
    type: "select",
  },
  { label: "Employees", slug: "employees", type: "number" },
  {
    config: { currency: "USD" },
    label: "Annual revenue",
    slug: "annual_revenue",
    type: "currency",
  },
];

const DEAL_STAGES = [
  option("lead", "Lead", "gray"),
  option("qualified", "Qualified", "blue"),
  option("proposal", "Proposal", "amber"),
  option("won", "Won", "green"),
  option("lost", "Lost", "red"),
];

/** A reference to Companies; its column mapping is derived when the column is created. */
const companyReference = (companiesId: string): ManagedAttributeSpec => ({
  label: "Company",
  referenceTo: companiesId,
  slug: "company",
  type: "record_reference",
});

/** The workspace's managed data source, if it has been created. */
export const findManagedSource = async (
  executor: DbExecutor,
  organizationId: string,
): Promise<DataSourceRow | null> =>
  (await executor.query.dataSource.findFirst({ where: { kind: "managed", organizationId } })) ??
  null;

const createManagedSource = async (tx: DbTransaction, organizationId: string) => {
  const schema = managedSchemaName(organizationId);
  try {
    await schemaManager.ensureSchema(schema);
  } catch (error) {
    throw toClientError(error);
  }
  const [source] = await tx
    .insert(dataSource)
    .values({
      accessMode: "read_write",
      kind: "managed",
      managedSchema: schema,
      name: MANAGED_SOURCE_NAME,
      nameKey: nameKey(MANAGED_SOURCE_NAME),
      organizationId,
      schemas: [schema],
    })
    .returning();
  if (!source) {
    throw new Error("Inserting the managed data source returned no row.");
  }
  return source;
};

const createDefaultObjects = async (tx: DbTransaction, source: DataSourceRow) => {
  const companies = await createManagedObject(tx, {
    adoptExisting: true,
    attributes: COMPANY_ATTRIBUTES,
    createdBy: null,
    description: "Organizations you work with.",
    icon: "building-2",
    labelPlural: "Companies",
    labelSingular: "Company",
    slug: "companies",
    source,
  });
  const people = await createManagedObject(tx, {
    adoptExisting: true,
    attributes: [
      { isLabel: true, label: "Name", slug: "name", type: "text" },
      { label: "Email", slug: "email", type: "email" },
      { label: "Phone", slug: "phone", type: "phone" },
      { label: "Job title", slug: "job_title", type: "text" },
      companyReference(companies.object.id),
      { label: "LinkedIn", slug: "linkedin", type: "url" },
    ],
    createdBy: null,
    description: "Contacts at the companies you work with.",
    icon: "user",
    labelPlural: "People",
    labelSingular: "Person",
    slug: "people",
    source,
  });
  const deals = await createManagedObject(tx, {
    adoptExisting: true,
    attributes: [
      { isLabel: true, label: "Name", slug: "name", type: "text" },
      { config: { currency: "USD" }, label: "Amount", slug: "amount", type: "currency" },
      { config: { options: DEAL_STAGES }, label: "Stage", slug: "stage", type: "select" },
      { label: "Close date", slug: "close_date", type: "date" },
      companyReference(companies.object.id),
    ],
    createdBy: null,
    description: "Opportunities in your pipeline.",
    icon: "handshake",
    labelPlural: "Deals",
    labelSingular: "Deal",
    slug: "deals",
    source,
  });
  return { companies, deals, people };
};

/** Everything a new workspace gets, in one transaction. Null when another call won the race. */
const bootstrapInTransaction = (organizationId: string) =>
  db.transaction(async (tx): Promise<SeedObjects | null> => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${LOCK_PREFIX + organizationId}))`);
    if (await findManagedSource(tx, organizationId)) {
      return null;
    }
    const source = await createManagedSource(tx, organizationId);
    const objects = await createDefaultObjects(tx, source);
    await installDefaultPlugins(tx, organizationId);
    await tx
      .insert(aiSettings)
      .values({ model: env.AI_DEFAULT_MODEL, organizationId, provider: "gateway" })
      .onConflictDoNothing({ target: aiSettings.organizationId });
    return objects;
  });

/**
 * Bootstraps the workspace unless it already is (no in-process memo: tests and scripts call this
 * directly; the app goes through `ensureWorkspace`). Returns whether this call did the work.
 */
export const bootstrapWorkspace = async (organizationId: string) => {
  if (await findManagedSource(db, organizationId)) {
    return false;
  }
  const created = await bootstrapInTransaction(organizationId);
  if (!created) {
    return false;
  }
  try {
    await seedSampleData(created);
  } catch (error) {
    // Sample rows are a convenience: the workspace is usable without them.
    console.error("[crm] seeding sample data failed", error);
  }
  return true;
};

const bootstrapped = new Set<string>();
const inFlight = new Map<string, Promise<void>>();

const bootstrapShared = async (organizationId: string) => {
  try {
    await bootstrapWorkspace(organizationId);
    bootstrapped.add(organizationId);
  } finally {
    inFlight.delete(organizationId);
  }
};

/**
 * Makes sure the workspace is bootstrapped. Cheap after the first call per process (an in-memory
 * set); concurrent calls in one process share one attempt.
 */
export const ensureWorkspace = async (organizationId: string) => {
  if (bootstrapped.has(organizationId)) {
    return;
  }
  let pending = inFlight.get(organizationId);
  if (!pending) {
    pending = bootstrapShared(organizationId);
    inFlight.set(organizationId, pending);
  }
  await pending;
};

/**
 * An object's schema rows for a read (`getObject`, the record service), bootstrapping a
 * workspace that was never opened: its default objects only exist after that, so when the object
 * isn't found the workspace is bootstrapped (`ensureWorkspace`, memoized) and the object looked
 * up once more. An object that exists is read without bootstrapping, so a workspace whose own
 * objects already use a default name (a connected `people` table) isn't forced through a
 * bootstrap that would refuse that name; a failed bootstrap is logged and the read stays
 * NOT_FOUND.
 */
export const loadWorkspaceObject = async (organizationId: string, ref: string) => {
  try {
    return await loadObjectSchema(db, organizationId, ref);
  } catch (error) {
    const missing = error instanceof ORPCError && error.code === "NOT_FOUND";
    if (!missing || bootstrapped.has(organizationId)) {
      throw error;
    }
    try {
      await ensureWorkspace(organizationId);
    } catch (bootstrapError) {
      console.error(
        `[crm] bootstrapping workspace ${organizationId} on a read failed`,
        bootstrapError,
      );
      throw error;
    }
    return await loadObjectSchema(db, organizationId, ref);
  }
};
