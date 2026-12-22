import "./testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import { refusalReasonOf } from "@repo/contract/error-data";
import { runInOrder } from "@repo/contract/run-in-order";
import { nameKey } from "@repo/contract/workspace/display-name";

import { connectDataSource, getDataSource, updateDataSource } from "./data-source/data-sources.ts";
import { updateField } from "./field/fields.ts";
import { listObjects } from "./object/object-list.ts";
import { getObject, updateObject } from "./object/objects.ts";
import type { ConnectedFixture } from "./testing/connected-source.ts";
import { createConnectedFixture } from "./testing/connected-source.ts";
import { dbSuiteSkip } from "./testing/db-suite.ts";
import { sourceConnection } from "./testing/source-database.ts";
import { closeTestPools } from "./testing/workspace.fixture.ts";

const FIXTURE = (S: string) => `
CREATE TABLE ${S}.people (id int PRIMARY KEY, name text, notes text, "NOTES" text);
CREATE TABLE ${S}.deals (id int PRIMARY KEY, title text);
`;

const ZERO_WIDTH_JOINER = String.fromCodePoint(0x20_0d);

const conflictSaying = (text: string) => (error: Error) =>
  error instanceof ORPCError &&
  error.code === "CONFLICT" &&
  refusalReasonOf(error) === "name-taken" &&
  error.message.includes(text);

describe("unique object and field names", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  before(async () => {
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
    const { fields } = await getObject(fixture.owner.workspace, imported.id);
    assert.deepEqual(
      fields.map((field) => [field.sourceColumn, field.label]),
      [
        ["name", "Name"],
        ["id", "Id"],
        ["notes", "Notes"],
        ["NOTES", "Notes (NOTES)"],
      ],
    );
  });

  test("a field's label is unique in its object: renaming to a taken one is a CONFLICT naming it", async () => {
    const people = await getObject(fixture.owner.workspace, "people");
    const jobTitle = people.fields.find((field) => field.slug === "job_title");
    assert.ok(jobTitle);

    const rename = async (label: string, object = "people", field = jobTitle.id) =>
      await updateField(fixture.owner.workspace, { field, label, object });

    await runInOrder(["name", "NAME", " Name ", "Ｎａｍｅ"], async (label) => {
      await assert.rejects(
        rename(label),
        conflictSaying('People already has a field called "'),
        label,
      );
    });

    const { field } = await rename("  Nick\tname  ");
    assert.equal(field.label, "Nick name", "stored on one line");
    await assert.rejects(
      rename("EMAIL"),
      conflictSaying('People already has a field called "EMAIL"'),
    );
    const renamed = await rename("NICK NAME");
    assert.equal(renamed.field.label, "NICK NAME");
    await assert.rejects(
      rename(ZERO_WIDTH_JOINER),
      (error: Error) => "code" in error && error.code === "BAD_REQUEST",
    );
    const deals = await getObject(fixture.owner.workspace, "deals");
    const amount = deals.fields.find((candidate) => candidate.slug === "amount");
    assert.ok(amount);
    await rename("Nick name", "deals", amount.id);
  });

  test("two renames to one label at once make one; the others are a CONFLICT", async () => {
    const deals = await getObject(fixture.owner.workspace, "deals");

    const fields = ["stage", "close_date", "company"].map((slug) =>
      deals.fields.find((field) => field.slug === slug),
    );

    const outcomes = await Promise.allSettled(
      ["Region", "REGION", "region"].map(
        async (label, index) =>
          await updateField(fixture.owner.workspace, {
            field: fields[index]?.id ?? "",
            label,
            object: "deals",
          }),
      ),
    );

    assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);

    for (const outcome of outcomes) {
      if (outcome.status === "rejected") {
        const reason: unknown = outcome.reason;
        assert.ok(
          reason instanceof Error &&
            conflictSaying(`${deals.object.labelPlural} already has a field called`)(reason),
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

  test("a data source's name is unique in its workspace, and a reference by name finds it in any case or width", async () => {
    const { workspace } = fixture.owner;
    const fixtureName = `Fixture ${fixture.schema}`;
    const taken = fixtureName.toUpperCase();
    await assert.rejects(
      connectDataSource(workspace, { ...sourceConnection(fixture.schema), name: taken }),
      conflictSaying(`A data source named "${taken}" already exists`),
    );

    const { dataSource: second } = await connectDataSource(workspace, {
      ...sourceConnection(fixture.schema),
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

    await runInOrder(
      ["warehouse", " Warehouse ", "Ｗａｒｅｈｏｕｓｅ", `Ware${ZERO_WIDTH_JOINER}house`],
      async (ref) => {
        const found = await getDataSource(workspace, ref);
        assert.equal(found.dataSource.id, second.id, ref);
      },
    );

    const fixtureSource = await getDataSource(workspace, fixtureName.toLowerCase());
    assert.equal(fixtureSource.dataSource.id, fixture.dataSourceId);
  });
});
