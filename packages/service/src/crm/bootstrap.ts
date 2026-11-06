/**
 * Workspace bootstrap: a workspace is set up when it is created (`createWorkspace`), in the
 * transaction that creates it. It gets its managed data source (a `ws_…` schema in our database)
 * with People, Companies and Deals as real tables and their default views; plugins and the model
 * provider start at their defaults (no rows). The managed source's and objects' rows commit with
 * the workspace or not at all. The schema's DDL runs on the managed source's own connections, so
 * a creation that fails drops the schema again. A few sample records are inserted once the
 * workspace has committed (`seedWorkspace`).
 */
import type { SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { dataSource } from "@repo/db/drizzle-schema";

import { managedSchemaManager, managedSchemaName } from "../datasource/managed/schema-manager";
import type { DbExecutor, DbTransaction } from "./db-executor";
import type { DataSourceRow, ObjectRow } from "./dto";
import { withClientErrors } from "./errors";
import type { ManagedAttributeSpec } from "./managed-objects";
import { createManagedObject } from "./managed-objects";
import type { SeedObjects } from "./sample-data";
import { seedSampleData } from "./sample-data";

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
  { label: "Annual revenue", slug: "annual_revenue", type: "currency" },
];

const DEAL_STAGES = [
  option("lead", "Lead", "gray"),
  option("qualified", "Qualified", "blue"),
  option("proposal", "Proposal", "amber"),
  option("won", "Won", "green"),
  option("lost", "Lost", "red"),
];

/** A reference to Companies; its column mapping is derived when the column is created. */
const companyReference = (companies: ObjectRow): ManagedAttributeSpec => ({
  label: "Company",
  referenceTo: companies,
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
  await withClientErrors(() => managedSchemaManager.ensureSchema(schema));
  const [source] = await tx
    .insert(dataSource)
    .values({
      accessMode: "read_write",
      connection: { schema },
      kind: "managed",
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
    attributes: [
      { isLabel: true, label: "Name", slug: "name", type: "text" },
      { label: "Email", slug: "email", type: "email" },
      { label: "Phone", slug: "phone", type: "phone" },
      { label: "Job title", slug: "job_title", type: "text" },
      companyReference(companies.object),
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
    attributes: [
      { isLabel: true, label: "Name", slug: "name", type: "text" },
      { label: "Amount", slug: "amount", type: "currency" },
      { config: { options: DEAL_STAGES }, label: "Stage", slug: "stage", type: "select" },
      { label: "Close date", slug: "close_date", type: "date" },
      companyReference(companies.object),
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

/** What a new workspace's bootstrap made: its managed source and default objects. */
export interface BootstrappedWorkspace {
  objects: SeedObjects;
  source: DataSourceRow;
}

/**
 * Sets up a new workspace in `tx`, the transaction creating it: its managed source (the schema's
 * DDL runs on the managed source's own connections) and default objects with their views.
 */
export const bootstrapWorkspace = async (
  tx: DbTransaction,
  organizationId: string,
): Promise<BootstrappedWorkspace> => {
  const source = await createManagedSource(tx, organizationId);
  return { objects: await createDefaultObjects(tx, source), source };
};

/**
 * Inserts a new workspace's sample records once it has committed. A failure is logged: sample
 * rows are a convenience, and the workspace is usable without them.
 */
export const seedWorkspace = async ({ objects, source }: BootstrappedWorkspace) => {
  try {
    await seedSampleData(source, objects);
  } catch (error) {
    console.error("[crm] seeding sample data failed", error);
  }
};
