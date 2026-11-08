// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { nameTakenData } from "@repo/contract/error-data";
import { nameKey } from "@repo/contract/workspace/display-name";
import { ORPCError } from "@orpc/server";

import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { customerConnection } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { closeTestPools } from "../testing/workspace-fixture";
import { updateAttribute } from "./attributes";
import {
  createDataSource,
  getDataSource,
  syncDataSourceRef,
  updateDataSource,
} from "./data-sources";
import { getObject, listObjects, updateObject } from "./objects";

/**
 * Names people tell things apart by (`names.ts`): an object's and a data source's name are unique
 * in their workspace and a field's label in its object, as names compare (case, width and
 * invisible characters aside), refused with a CONFLICT that names the taken name; a reference by
 * name finds the one thing so named; a race of two renames makes one; and a sync picks a free
 * name itself. Real Postgres: our database and a customer's (a throwaway schema).
 */
const FIXTURE = (S: string) => `
CREATE TABLE ${S}.people (id int PRIMARY KEY, name text, notes text, "NOTES" text);
CREATE TABLE ${S}.deals (id int PRIMARY KEY, title text);
`;

/** Joins characters, and is seen by nobody (escaped: a formatter keeps it out of the source). */
const ZERO_WIDTH_JOINER = String.fromCodePoint(0x20_0d);

/** Matches a name-taken CONFLICT (`nameTakenData`) whose message says `text`. */
const conflictSaying = (text: string) => (error: Error) =>
  error instanceof ORPCError &&
  error.code === "CONFLICT" &&
  nameTakenData.safeParse(error.data).success &&
  error.message.includes(text);

describe("unique object and field names", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  before(async () => {
    // A connected source whose tables are browsed after the Sales sample's People and Deals.
    fixture = await createConnectedFixture(FIXTURE, { sales: true });
  });

  after(async () => {
    try {
      await fixture.remove();
    } finally {
      await closeTestPools();
    }
  });

  test("nameKey: one name whatever its case, width or invisible characters", () => {
    for (const same of ["NOTES", "notes", " Notes ", `Notes${ZERO_WIDTH_JOINER}`, "Ｎｏｔｅｓ"]) {
      assert.equal(nameKey(same), nameKey("Notes"), JSON.stringify(same));
    }
    assert.equal(nameKey("STRASSE"), nameKey("Straße"));
    assert.notEqual(nameKey("Notes"), nameKey("Note"));
  });

  test("a sync names a table after its schema when the workspace has an object called that, and a column after itself when its label is taken", async () => {
    const { objects } = await listObjects(fixture.owner.workspace);
    const names = objects.map((object) => [object.labelPlural, object.labelSingular]);
    assert.deepEqual(
      names
        .filter(([plural]) => /^(?:People|Deals)/u.test(plural ?? ""))
        .toSorted(([a = ""], [b = ""]) => a.localeCompare(b)),
      [
        ["Deals", "Deal"],
        [`Deals (${fixture.schema})`, `Deal (${fixture.schema})`],
        ["People", "Person"],
        [`People (${fixture.schema})`, `Person (${fixture.schema})`],
      ],
    );
    const imported = objects.find((object) => object.labelPlural === `People (${fixture.schema})`);
    assert.ok(imported);
    const { attributes } = await getObject(fixture.owner.workspace, imported.id);
    assert.deepEqual(
      attributes.map((attribute) => [attribute.columnName, attribute.label]),
      [
        ["id", "Id"],
        ["name", "Name"],
        ["notes", "Notes"],
        ["NOTES", "Notes (NOTES)"],
      ],
    );
  });

  test("a field's label is unique in its object: renaming to a taken one is a CONFLICT naming it", async () => {
    const people = await getObject(fixture.owner.workspace, "people");
    const jobTitle = people.attributes.find((attribute) => attribute.slug === "job_title");
    assert.ok(jobTitle);
    const rename = (label: string, object = "people", attribute = jobTitle.id) =>
      updateAttribute(fixture.owner.workspace, { attribute, label, object });
    for (const label of ["name", "NAME", " Name ", "Ｎａｍｅ"]) {
      await assert.rejects(
        rename(label),
        conflictSaying('People already has a field called "'),
        label,
      );
    }
    const { attribute } = await rename("  Nick\tname  ");
    assert.equal(attribute.label, "Nick name", "stored on one line");
    await assert.rejects(
      rename("EMAIL"),
      conflictSaying('People already has a field called "EMAIL"'),
    );
    // Its own name, in another case, is a rename, not a conflict.
    const renamed = await rename("NICK NAME");
    assert.equal(renamed.attribute.label, "NICK NAME");
    await assert.rejects(
      rename(ZERO_WIDTH_JOINER),
      (error: Error) => "code" in error && error.code === "BAD_REQUEST",
    );
    // The same label on another object is fine.
    const deals = await getObject(fixture.owner.workspace, "deals");
    const amount = deals.attributes.find((field) => field.slug === "amount");
    assert.ok(amount);
    await rename("Nick name", "deals", amount.id);
  });

  test("two renames to one label at once make one; the others are a CONFLICT", async () => {
    const deals = await getObject(fixture.owner.workspace, "deals");
    const fields = ["stage", "close_date", "company"].map((slug) =>
      deals.attributes.find((attribute) => attribute.slug === slug),
    );
    const outcomes = await Promise.allSettled(
      ["Region", "REGION", "region"].map((label, index) =>
        updateAttribute(fixture.owner.workspace, {
          attribute: fields[index]?.id ?? "",
          label,
          object: "deals",
        }),
      ),
    );
    assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") {
        assert.ok(
          conflictSaying(`${deals.object.labelPlural} already has a field called`)(outcome.reason),
        );
      }
    }
  });

  test("an object's name is unique in its workspace: renaming to a taken one is a CONFLICT naming it", async () => {
    const companies = await getObject(fixture.owner.workspace, "companies");
    await assert.rejects(
      updateObject(fixture.owner.workspace, { labelPlural: "DEALS", object: companies.object.id }),
      conflictSaying('This workspace already has an object called "DEALS"'),
    );
    const renamed = await updateObject(fixture.owner.workspace, {
      labelPlural: "COMPANIES",
      object: companies.object.id,
    });
    assert.equal(renamed.object.labelPlural, "COMPANIES");
  });

  test("a sync names a new column after itself when a field already has its label", async () => {
    const { objects } = await listObjects(fixture.owner.workspace);
    const imported = objects.find((object) => object.labelPlural === `Deals (${fixture.schema})`);
    assert.ok(imported);
    const loaded = await getObject(fixture.owner.workspace, imported.id);
    const title = loaded.attributes.find((attribute) => attribute.columnName === "title");
    assert.ok(title);
    await updateAttribute(fixture.owner.workspace, {
      attribute: title.id,
      label: "Owner",
      object: imported.id,
    });
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.deals ADD COLUMN owner text`);
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    const { attributes } = await getObject(fixture.owner.workspace, imported.id);
    assert.deepEqual(
      attributes
        .filter((attribute) => attribute.label.startsWith("Owner"))
        .map((attribute) => [attribute.columnName, attribute.label]),
      [
        ["title", "Owner"],
        ["owner", "Owner (owner)"],
      ],
    );
  });

  test("a data source's name is unique in its workspace, and a reference by name finds it in any case or width", async () => {
    const { workspace } = fixture.owner;
    const fixtureName = `Fixture ${fixture.schema}`;
    const taken = fixtureName.toUpperCase();
    await assert.rejects(
      createDataSource(workspace, { ...customerConnection(fixture.schema), name: taken }),
      conflictSaying(`A data source named "${taken}" already exists`),
    );
    const { dataSource: second } = await createDataSource(workspace, {
      ...customerConnection(fixture.schema),
      name: "Warehouse",
    });
    await assert.rejects(
      updateDataSource(workspace, { dataSource: second.id, name: "SALES" }),
      conflictSaying('A data source named "SALES" already exists'),
    );
    const renamed = await updateDataSource(workspace, {
      dataSource: second.id,
      name: "WAREHOUSE",
    });
    assert.equal(renamed.dataSource.name, "WAREHOUSE");
    for (const ref of [
      "warehouse",
      " Warehouse ",
      "Ｗａｒｅｈｏｕｓｅ",
      `Ware${ZERO_WIDTH_JOINER}house`,
    ]) {
      const found = await getDataSource(workspace, ref);
      assert.equal(found.dataSource.id, second.id, ref);
    }
    const fixtureSource = await getDataSource(workspace, fixtureName.toLowerCase());
    assert.equal(fixtureSource.dataSource.id, fixture.dataSourceId);
  });
});
