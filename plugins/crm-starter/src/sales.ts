/**
 * The sales template's body: Companies, People and Deals as managed tables, Deals with a
 * Pipeline board grouped by stage, and a handful of sample records so a new workspace's grids
 * aren't empty. The samples are ordinary rows (delete them like any other): companies say so in
 * their description, people use `.example` addresses and deal names end in "(sample)". Server
 * only: the manifest declares the template, this binds what it makes.
 */
import type { SelectOption, SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import type {
  TemplateObject,
  TemplateServerBinding,
} from "@repo/plugin-sdk/contributions/templates";

const option = (value: string, label: string, color: SelectOptionColor): SelectOption => ({
  color,
  label,
  value,
});

const SAMPLE_NOTE = "Sample company — delete it once you've added your own.";

const COMPANIES: TemplateObject = {
  description: "Organizations you work with.",
  fields: [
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
  ],
  icon: "building-2",
  labelPlural: "Companies",
  labelSingular: "Company",
  rows: [
    {
      key: "acme",
      values: {
        annual_revenue: 12_500_000,
        description: `Developer tools for data teams. ${SAMPLE_NOTE}`,
        domain: "acme.example",
        employees: 120,
        industry: "software",
        name: "Acme Corp",
      },
    },
    {
      key: "globex",
      values: {
        annual_revenue: 98_000_000,
        description: `Industrial parts and logistics. ${SAMPLE_NOTE}`,
        domain: "globex.example",
        employees: 860,
        industry: "manufacturing",
        name: "Globex",
      },
    },
    {
      key: "initech",
      values: {
        annual_revenue: 4_200_000,
        description: `Payments infrastructure for small banks. ${SAMPLE_NOTE}`,
        domain: "initech.example",
        employees: 45,
        industry: "financial_services",
        name: "Initech",
      },
    },
  ],
  slug: "companies",
};

const PEOPLE: TemplateObject = {
  description: "Contacts at the companies you work with.",
  fields: [
    { isLabel: true, label: "Name", slug: "name", type: "text" },
    { label: "Email", slug: "email", type: "email" },
    { label: "Phone", slug: "phone", type: "phone" },
    { label: "Job title", slug: "job_title", type: "text" },
    { label: "Company", references: "companies", slug: "company", type: "record_reference" },
    { label: "LinkedIn", slug: "linkedin", type: "url" },
  ],
  icon: "user",
  labelPlural: "People",
  labelSingular: "Person",
  rows: [
    {
      refs: { company: "acme" },
      values: {
        email: "ava.patel@acme.example",
        job_title: "CTO",
        name: "Ava Patel",
        phone: "+1 555 0101",
      },
    },
    {
      refs: { company: "acme" },
      values: {
        email: "noah.kim@acme.example",
        job_title: "Head of Data",
        name: "Noah Kim",
        phone: "+1 555 0102",
      },
    },
    {
      refs: { company: "globex" },
      values: {
        email: "maya.rossi@globex.example",
        job_title: "VP Operations",
        name: "Maya Rossi",
        phone: "+1 555 0103",
      },
    },
    {
      refs: { company: "initech" },
      values: {
        email: "leo.okafor@initech.example",
        job_title: "Founder & CEO",
        name: "Leo Okafor",
        phone: "+1 555 0104",
      },
    },
  ],
  slug: "people",
};

const DEALS: TemplateObject = {
  description: "Opportunities in your pipeline.",
  fields: [
    { isLabel: true, label: "Name", slug: "name", type: "text" },
    { label: "Amount", slug: "amount", type: "currency" },
    {
      config: {
        options: [
          option("lead", "Lead", "gray"),
          option("qualified", "Qualified", "blue"),
          option("proposal", "Proposal", "amber"),
          option("won", "Won", "green"),
          option("lost", "Lost", "red"),
        ],
      },
      label: "Stage",
      slug: "stage",
      type: "select",
    },
    { label: "Close date", slug: "close_date", type: "date" },
    { label: "Company", references: "companies", slug: "company", type: "record_reference" },
  ],
  icon: "handshake",
  labelPlural: "Deals",
  labelSingular: "Deal",
  rows: [
    {
      dates: { close_date: 30 },
      refs: { company: "acme" },
      values: { amount: 24_000, name: "Acme annual plan (sample)", stage: "proposal" },
    },
    {
      dates: { close_date: 45 },
      refs: { company: "globex" },
      values: { amount: 8000, name: "Globex pilot (sample)", stage: "qualified" },
    },
    {
      dates: { close_date: -10 },
      refs: { company: "initech" },
      values: { amount: 15_000, name: "Initech expansion (sample)", stage: "won" },
    },
  ],
  slug: "deals",
  views: [{ name: "Pipeline", options: { groupBy: "stage" }, type: "kanban/board" }],
};

/** In creation order: People and Deals reference Companies. */
export const SALES: TemplateServerBinding = { objects: [COMPANIES, PEOPLE, DEALS] };
