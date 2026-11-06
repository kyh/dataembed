/**
 * A handful of sample records so a new workspace's grids aren't empty. They are ordinary rows
 * (delete them like any other); companies say so in their description, people use `.example`
 * addresses and deal names end in "(sample)". Written straight through the managed source's
 * writer, without timeline events or plugin announcements.
 */
import type { JsonValue } from "@repo/contract/crm/value-schema";

import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { bindingOf } from "./metadata";
import { openSource } from "./sources";

interface SeedObject {
  attributes: AttributeRow[];
  object: ObjectRow;
}

export interface SeedObjects {
  companies: SeedObject;
  deals: SeedObject;
  people: SeedObject;
}

type SampleValues = Record<string, JsonValue>;

const SAMPLE_NOTE = "Sample company — delete it once you've added your own.";

const COMPANIES: SampleValues[] = [
  {
    annual_revenue: 12_500_000,
    description: `Developer tools for data teams. ${SAMPLE_NOTE}`,
    domain: "acme.example",
    employees: 120,
    industry: "software",
    name: "Acme Corp",
  },
  {
    annual_revenue: 98_000_000,
    description: `Industrial parts and logistics. ${SAMPLE_NOTE}`,
    domain: "globex.example",
    employees: 860,
    industry: "manufacturing",
    name: "Globex",
  },
  {
    annual_revenue: 4_200_000,
    description: `Payments infrastructure for small banks. ${SAMPLE_NOTE}`,
    domain: "initech.example",
    employees: 45,
    industry: "financial_services",
    name: "Initech",
  },
];

const PEOPLE: (SampleValues & { companyIndex: number })[] = [
  {
    companyIndex: 0,
    email: "ava.patel@acme.example",
    job_title: "CTO",
    name: "Ava Patel",
    phone: "+1 555 0101",
  },
  {
    companyIndex: 0,
    email: "noah.kim@acme.example",
    job_title: "Head of Data",
    name: "Noah Kim",
    phone: "+1 555 0102",
  },
  {
    companyIndex: 1,
    email: "maya.rossi@globex.example",
    job_title: "VP Operations",
    name: "Maya Rossi",
    phone: "+1 555 0103",
  },
  {
    companyIndex: 2,
    email: "leo.okafor@initech.example",
    job_title: "Founder & CEO",
    name: "Leo Okafor",
    phone: "+1 555 0104",
  },
];

const DEALS: (SampleValues & { companyIndex: number; closeInDays: number })[] = [
  {
    amount: 24_000,
    closeInDays: 30,
    companyIndex: 0,
    name: "Acme annual plan (sample)",
    stage: "proposal",
  },
  {
    amount: 8000,
    closeInDays: 45,
    companyIndex: 1,
    name: "Globex pilot (sample)",
    stage: "qualified",
  },
  {
    amount: 15_000,
    closeInDays: -10,
    companyIndex: 2,
    name: "Initech expansion (sample)",
    stage: "won",
  },
];

const DAY_MS = 86_400_000;

const isoDay = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

/**
 * Inserts the sample rows into the workspace's managed `source`; returns nothing (ids are only
 * needed to link references).
 */
export const seedSampleData = async (source: DataSourceRow, objects: SeedObjects) => {
  const { writer } = openSource(source);
  /** One insert per object, its rows in order; their ids, in the same order. */
  const insert = async (target: SeedObject, rows: readonly SampleValues[]) => {
    const columnRows = rows.map((values) => {
      const columns: SampleValues = {};
      for (const row of target.attributes) {
        const value = values[row.slug];
        if (row.columnName && value !== undefined) {
          columns[row.columnName] = value;
        }
      }
      return columns;
    });
    // Sample rows record no intent: nothing is booked for them.
    const { written } = await writer.insert(
      bindingOf(source, target.object, target.attributes),
      columnRows,
      () => Promise.resolve(null),
    );
    return written.map(({ row }) => row.id);
  };

  const companyIds = await insert(objects.companies, COMPANIES);
  await insert(
    objects.people,
    PEOPLE.map(({ companyIndex, ...person }) => ({
      ...person,
      company: companyIds[companyIndex] ?? null,
    })),
  );
  await insert(
    objects.deals,
    DEALS.map(({ closeInDays, companyIndex, ...deal }) => ({
      ...deal,
      close_date: isoDay(closeInDays),
      company: companyIds[companyIndex] ?? null,
    })),
  );
};
