import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { makeField, makeObject } from "@repo/plugin-sdk/testing";

import {
  codeTableOf,
  ddlCode,
  drizzleCode,
  kyselyCode,
  prismaCode,
  typescriptCode,
  zodCode,
} from "./object-code.ts";

const COMPANIES = makeObject({ id: "o-companies", sourceSchema: "public" });

const PEOPLE = makeObject({
  id: "o-people",
  labelPlural: "People",
  labelSingular: "Person",
  slug: "people",
  sourceSchema: "public",
  sourceTable: "people",
});

const peopleFields = [
  makeField({
    hasDefault: true,
    nullable: false,
    isPrimaryKey: true,
    position: 0,
    slug: "id",
    sourceType: "uuid",
  }),
  makeField({ nullable: false, position: 1, slug: "name" }),
  makeField({
    config: {
      options: [
        { color: "blue", label: "Lead", value: "lead" },
        { color: "green", label: "Won", value: "won" },
      ],
    },
    position: 2,
    slug: "stage",
    type: "select",
  }),
  makeField({
    config: {
      reference: { columns: ["company"], targetColumns: ["id"], targetObjectId: "o-companies" },
    },
    position: 3,
    slug: "company",
    sourceType: "uuid",
    type: "record_reference",
  }),
  makeField({ isArray: true, position: 4, slug: "tags" }),
  makeField({ position: 5, slug: "created_at", sourceType: "timestamptz", type: "timestamp" }),
  makeField({ position: 6, slug: "headcount", sourceType: "int8", type: "number" }),
  makeField({ position: 7, slug: "profile", sourceType: "jsonb", type: "json" }),
  makeField({ missing: true, position: 8, slug: "gone" }),
];

const people = codeTableOf(PEOPLE, peopleFields, [COMPANIES, PEOPLE]);

describe("code from an object's fields", () => {
  test("a TypeScript type of the row, keyed by column, options as a union", () => {
    assert.equal(
      typescriptCode(people),
      [
        "export interface Person {",
        "  id: string;",
        "  name: string;",
        '  stage: "lead" | "won" | null;',
        "  company: string | null;",
        "  tags: string[] | null;",
        "  created_at: Date | null;",
        "  headcount: number | null;",
        "  profile: unknown;",
        "}",
      ].join("\n"),
    );
  });

  test("a zod schema with its inferred type", () => {
    assert.equal(
      zodCode(people),
      [
        'import { z } from "zod";',
        "",
        "export const personSchema = z.object({",
        "  id: z.guid(),",
        "  name: z.string(),",
        '  stage: z.enum(["lead", "won"]).nullable(),',
        "  company: z.guid().nullable(),",
        "  tags: z.array(z.string()).nullable(),",
        "  created_at: z.date().nullable(),",
        "  headcount: z.number().int().nullable(),",
        "  profile: z.json().nullable(),",
        "});",
        "",
        "export type Person = z.infer<typeof personSchema>;",
      ].join("\n"),
    );
  });

  test("a Drizzle pgTable with its key, references and only the builders it uses", () => {
    assert.equal(
      drizzleCode(people),
      [
        'import { bigint, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";',
        "",
        "export const people = pgTable(",
        '  "people",',
        "  {",
        "    id: uuid().primaryKey(),",
        "    name: text().notNull(),",
        '    stage: text({ enum: ["lead", "won"] }),',
        "    company: uuid().references(() => companies.id),",
        "    tags: text().array(),",
        "    created_at: timestamp({ withTimezone: true }),",
        '    headcount: bigint({ mode: "number" }),',
        "    profile: jsonb(),",
        "  },",
        ");",
      ].join("\n"),
    );
  });

  test("a Prisma model as db pull names it, with its relation and native types", () => {
    assert.equal(
      prismaCode(people),
      [
        "model people {",
        "  id String @id @default(dbgenerated()) @db.Uuid",
        "  name String",
        "  stage String?",
        "  company String? @db.Uuid",
        "  companies companies? @relation(fields: [company], references: [id])",
        "  tags String[]",
        "  created_at DateTime? @db.Timestamptz",
        "  headcount BigInt?",
        "  profile Json?",
        "}",
      ].join("\n"),
    );
  });

  test("a Kysely table interface and its Database entry, a defaulted column Generated", () => {
    assert.equal(
      kyselyCode(people),
      [
        'import type { Generated } from "kysely";',
        "",
        "export interface People {",
        "  id: Generated<string>;",
        "  name: string;",
        '  stage: "lead" | "won" | null;',
        "  company: string | null;",
        "  tags: string[] | null;",
        "  created_at: Date | null;",
        "  headcount: number | null;",
        "  profile: unknown;",
        "}",
        "",
        "export interface Database {",
        "  people: People;",
        "}",
      ].join("\n"),
    );
  });

  test("the CREATE TABLE, quoting every name, with its key and foreign keys", () => {
    assert.equal(
      ddlCode(people),
      [
        'CREATE TABLE "public"."people" (',
        '  "id" uuid NOT NULL,',
        '  "name" text NOT NULL,',
        '  "stage" text,',
        '  "company" uuid,',
        '  "tags" text[],',
        '  "created_at" timestamptz,',
        '  "headcount" int8,',
        '  "profile" jsonb,',
        '  PRIMARY KEY ("id"),',
        '  FOREIGN KEY ("company") REFERENCES "public"."companies" ("id")',
        ");",
      ].join("\n"),
    );
  });

  test("a schema other than public, an enum, a composite key, a type it doesn't know and awkward names", () => {
    const visits = codeTableOf(
      makeObject({
        id: "o-visits",
        labelSingular: "Site visit",
        keyColumns: ["site", "Day Of"],
        sourceSchema: "sales_1",
        sourceTable: "site-visits",
      }),
      [
        makeField({ nullable: false, position: 0, slug: "site", sourceType: "int4" }),
        makeField({
          sourceColumn: "Day Of",
          nullable: false,
          position: 1,
          slug: "day_of",
          sourceType: "date",
        }),
        makeField({
          config: { options: [{ color: "gray", label: "Low", value: "low" }] },
          isArray: true,
          position: 2,
          slug: "levels",
          sourceType: '"sales_1"."visit ""level"""',
          type: "multi_select",
        }),
        makeField({ position: 3, slug: "fee", sourceType: "money" }),
      ],
      [],
    );

    assert.equal(
      typescriptCode(visits),
      [
        "export interface SiteVisit {",
        "  site: number;",
        '  "Day Of": string;',
        '  levels: "low"[] | null;',
        "  fee: string | null;",
        "}",
      ].join("\n"),
    );
    assert.equal(
      drizzleCode(visits),
      [
        'import { customType, date, integer, pgSchema, primaryKey } from "drizzle-orm/pg-core";',
        "",
        'export const sales1Schema = pgSchema("sales_1");',
        'const money = customType<{ data: string }>({ dataType: () => "money" });',
        'export const visitLevel = sales1Schema.enum("visit \\"level\\"", ["low"]);',
        "",
        "export const siteVisits = sales1Schema.table(",
        '  "site-visits",',
        "  {",
        "    site: integer().notNull(),",
        '    "Day Of": date().notNull(),',
        "    levels: visitLevel().array(),",
        "    fee: money(),",
        "  },",
        '  (table) => [primaryKey({ columns: [table.site, table["Day Of"]] })],',
        ");",
      ].join("\n"),
    );
    assert.equal(
      prismaCode(visits),
      [
        "model site_visits {",
        "  site Int",
        '  Day_Of DateTime @map("Day Of") @db.Date',
        "  levels visit_level[]",
        '  fee Unsupported("money")?',
        "",
        "  @@id([site, Day_Of])",
        '  @@map("site-visits")',
        '  @@schema("sales_1")',
        "}",
        "",
        "enum visit_level {",
        "  low",
        '  @@map("visit \\"level\\"")',
        '  @@schema("sales_1")',
        "}",
      ].join("\n"),
    );
    assert.equal(
      kyselyCode(visits),
      [
        "export interface SiteVisits {",
        "  site: number;",
        '  "Day Of": string;',
        '  levels: "low"[] | null;',
        "  fee: string | null;",
        "}",
        "",
        "export interface Database {",
        '  "sales_1.site-visits": SiteVisits;',
        "}",
      ].join("\n"),
    );
    assert.equal(
      ddlCode(visits),
      [
        'CREATE TABLE "sales_1"."site-visits" (',
        '  "site" int4 NOT NULL,',
        '  "Day Of" date NOT NULL,',
        '  "levels" "sales_1"."visit ""level"""[],',
        '  "fee" money,',
        '  PRIMARY KEY ("site", "Day Of")',
        ");",
      ].join("\n"),
    );
  });

  test("a public table that reaches another schema names every block's schema for Prisma", () => {
    const orders = codeTableOf(
      makeObject({ id: "o-orders", sourceSchema: "public", sourceTable: "orders" }),
      [
        makeField({
          config: { options: [{ color: "gray", label: "Open", value: "open" }] },
          nullable: false,
          slug: "status",
          sourceType: '"billing"."order_status"',
          type: "select",
        }),
      ],
      [],
    );

    assert.equal(
      prismaCode(orders),
      [
        "model orders {",
        "  status order_status",
        "",
        '  @@schema("public")',
        "}",
        "",
        "enum order_status {",
        "  open",
        '  @@schema("billing")',
        "}",
      ].join("\n"),
    );

    const invoices = codeTableOf(
      makeObject({ id: "o-invoices", sourceSchema: "public", sourceTable: "invoices" }),
      [
        makeField({
          config: {
            reference: {
              columns: ["account"],
              targetColumns: ["id"],
              targetObjectId: "o-accounts",
            },
          },
          nullable: false,
          slug: "account",
          sourceType: "int4",
          type: "record_reference",
        }),
      ],
      [makeObject({ id: "o-accounts", sourceSchema: "billing", sourceTable: "accounts" })],
    );

    assert.match(prismaCode(invoices), /@@schema\("public"\)/u);
  });

  test("a reference whose target the page doesn't know is left out, and a keyless table has no key", () => {
    const orphan = codeTableOf(
      makeObject({ keyColumns: null, sourceSchema: "public" }),
      peopleFields.slice(3, 4),
      [],
    );

    assert.equal(orphan.columns[0]?.reference, null);
    assert.equal(
      ddlCode(orphan),
      ['CREATE TABLE "public"."companies" (', '  "company" uuid', ");"].join("\n"),
    );
  });
});
