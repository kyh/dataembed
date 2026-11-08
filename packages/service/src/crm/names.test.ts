// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { nameTakenData } from "@repo/contract/error-data";
import { nameKey } from "@repo/contract/workspace/display-name";
import { ORPCError } from "@orpc/server";

import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture, customerConnection } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { bootstrapTestWorkspace, closeTestPools } from "../testing/workspace-fixture";
import { createAttribute, updateAttribute } from "./attributes";
import { createDataSource, getDataSource, updateDataSource } from "./data-sources";
import { syncDataSource } from "./import";
import { createObject, getObject, listObjects, updateObject } from "./objects";

/**
 * Names people tell things apart by (`names.ts`): an object's and a data source's name are unique
 * in their workspace and a field's label in its object, as names compare (case, width and
 * invisible characters aside), refused with a CONFLICT that names the taken name; a reference by
 * name finds the one thing so named; a race of two creates makes one; and import picks a free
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
    // A connected source whose tables are imported after the workspace's own People and Deals.
    fixture = await createConnectedFixture(FIXTURE, []);
    await bootstrapTestWorkspace(fixture.owner.organizationId);
    await fixture.importMore(["people", "deals"]);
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

  test("import names a table after its schema when the workspace has an object called that, and a column after itself when its label is taken", async () => {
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

  test("a field's label is unique in its object: creating or renaming to a taken one is a CONFLICT naming it", async () => {
    const people = await getObject(fixture.owner.workspace, "people");
    for (const label of ["name", "NAME", " Name ", "Ｎａｍｅ"]) {
      await assert.rejects(
        createAttribute(fixture.owner.workspace, {
          config: {},
          label,
          object: people.object.id,
          type: "text",
        }),
        conflictSaying('People already has a field called "'),
        label,
      );
    }
    const { attribute } = await createAttribute(fixture.owner.workspace, {
      config: {},
      label: "  Nick\tname  ",
      object: people.object.id,
      type: "text",
    });
    assert.equal(attribute.label, "Nick name", "stored on one line");
    await assert.rejects(
      updateAttribute(fixture.owner.workspace, {
        attribute: attribute.id,
        label: "EMAIL",
        object: "people",
      }),
      conflictSaying('People already has a field called "EMAIL"'),
    );
    // Its own name, in another case, is a rename, not a conflict.
    const renamed = await updateAttribute(fixture.owner.workspace, {
      attribute: attribute.id,
      label: "NICK NAME",
      object: "people",
    });
    assert.equal(renamed.attribute.label, "NICK NAME");
    await assert.rejects(
      createAttribute(fixture.owner.workspace, {
        config: {},
        label: ZERO_WIDTH_JOINER,
        object: people.object.id,
        type: "text",
      }),
      (error: Error) => "code" in error && error.code === "BAD_REQUEST",
    );
    // The same label on another object is fine.
    const deals = await getObject(fixture.owner.workspace, "deals");
    await createAttribute(fixture.owner.workspace, {
      config: {},
      label: "Nick name",
      object: deals.object.id,
      type: "text",
    });
  });

  test("two creates of one label at once make one field; the other is a CONFLICT", async () => {
    const deals = await getObject(fixture.owner.workspace, "deals");
    const outcomes = await Promise.allSettled(
      ["Region", "REGION", "region"].map((label) =>
        createAttribute(fixture.owner.workspace, {
          config: {},
          label,
          object: deals.object.id,
          type: "text",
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

  test("an object's name is unique in its workspace: creating or renaming to a taken one is a CONFLICT naming it", async () => {
    await assert.rejects(
      createObject(fixture.owner.workspace, {
        icon: "box",
        labelPlural: "people",
        labelSingular: "Person",
      }),
      conflictSaying('This workspace already has an object called "people"'),
    );
    const projects = await createObject(fixture.owner.workspace, {
      icon: "box",
      labelPlural: "Projects",
      labelSingular: "Project",
    });
    await assert.rejects(
      updateObject(fixture.owner.workspace, { labelPlural: "DEALS", object: projects.object.id }),
      conflictSaying('This workspace already has an object called "DEALS"'),
    );
    const renamed = await updateObject(fixture.owner.workspace, {
      labelPlural: "PROJECTS",
      object: projects.object.id,
    });
    assert.equal(renamed.object.labelPlural, "PROJECTS");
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
    await syncDataSource(fixture.owner.workspace, fixture.dataSourceId);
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
      updateDataSource(workspace, { dataSource: second.id, name: "workspace DATABASE" }),
      conflictSaying('A data source named "workspace DATABASE" already exists'),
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
