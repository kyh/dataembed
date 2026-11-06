// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { CrmObject } from "@repo/contract/object/object-schema";

import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { closeTestPools } from "../testing/workspace-fixture";
import { createAttribute } from "./attributes";
import { capabilitiesOf, valueWriteRefusal } from "./capabilities";
import { describeAttribute } from "./describe";
import type { AttributeRow } from "./dto";
import { toAttribute } from "./dto";
import { getObject } from "./objects";
import { getRecord, listRecords, updateRecord } from "./records";

/** What attributes allow, as clients and agents are told it: the rules the record service keeps. */

const row = (patch: Partial<AttributeRow> = {}): AttributeRow => ({
  columnName: "name",
  config: {},
  createdAt: new Date(0),
  description: null,
  drift: "ok",
  id: "00000000-0000-4000-8000-000000000001",
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: "Name",
  labelKey: "name",
  objectId: "00000000-0000-4000-8000-000000000002",
  organizationId: "org",
  position: 0,
  slug: "name",
  sourceType: "text",
  storage: "column",
  type: "text",
  updatedAt: new Date(0),
  ...patch,
});

const overlay = (patch: Partial<AttributeRow> = {}) =>
  row({ columnName: null, sourceType: null, storage: "overlay", ...patch });

type ObjectAccess = Pick<CrmObject, "canInsert" | "canUpdate" | "primaryKey">;

const writable: ObjectAccess = { canInsert: true, canUpdate: true, primaryKey: ["id"] };
const readOnlySource: ObjectAccess = { canInsert: false, canUpdate: false, primaryKey: ["id"] };
const keyless: ObjectAccess = { canInsert: false, canUpdate: false, primaryKey: null };

const writes = (attribute: AttributeRow, object: ObjectAccess) =>
  capabilitiesOf(attribute, object).writable;

describe("writable", () => {
  test("JSON and reference columns are written like any other column", () => {
    assert.deepEqual(writes(row({ type: "json" }), writable), { create: true, update: true });
    assert.deepEqual(writes(row({ type: "record_reference" }), writable), {
      create: true,
      update: true,
    });
  });

  test("a key column is set when a record is created, never changed after", () => {
    const key = row({ isPrimaryKey: true });
    assert.deepEqual(writes(key, writable), { create: true, update: false });
    assert.match(valueWriteRefusal(key, "update") ?? "", /part of the record's key/u);
  });

  test("system, read-only and missing columns take no writes", () => {
    for (const patch of [{ isSystem: true }, { isReadOnly: true }, { drift: "missing" as const }]) {
      assert.deepEqual(writes(row(patch), writable), { create: false, update: false });
    }
  });

  test("columns follow the object's access; stored values update on a read-only source", () => {
    assert.deepEqual(writes(row(), readOnlySource), { create: false, update: false });
    assert.deepEqual(writes(overlay(), readOnlySource), { create: false, update: true });
    assert.deepEqual(writes(overlay(), keyless), { create: false, update: false });
  });
});

describe("sortable and filterVariant", () => {
  test("live columns sort, but not JSON, references or a type no longer registered", () => {
    for (const type of ["text", "number", "date", "select"]) {
      assert.equal(capabilitiesOf(row({ type }), writable).sortable, true, type);
    }
    for (const type of ["json", "record_reference", "gone/type"]) {
      assert.equal(capabilitiesOf(row({ type }), writable).sortable, false, type);
    }
    assert.equal(capabilitiesOf(overlay(), writable).sortable, false);
    assert.equal(capabilitiesOf(row({ drift: "missing" }), writable).sortable, false);
  });

  test("filters run with the field type's variant, a plugin's as it declares", () => {
    assert.equal(
      capabilitiesOf(row({ type: "multi_select" }), writable).filterVariant,
      "multiSelect",
    );
    assert.equal(capabilitiesOf(row({ type: "json" }), writable).filterVariant, "none");
    assert.equal(capabilitiesOf(overlay({ type: "ai-enrich/ai" }), writable).filterVariant, "text");
  });

  test("a gone column, an unknown type and stored values without a key can't be filtered", () => {
    assert.equal(capabilitiesOf(row({ drift: "missing" }), writable).filterVariant, null);
    assert.equal(capabilitiesOf(overlay({ type: "gone/type" }), writable).filterVariant, null);
    assert.equal(capabilitiesOf(overlay(), keyless).filterVariant, null);
  });
});

describe("what agents are told", () => {
  const object: CrmObject = {
    approxRows: null,
    canDelete: true,
    canInsert: true,
    canUpdate: true,
    color: null,
    dataSourceId: "00000000-0000-4000-8000-000000000003",
    description: null,
    icon: "box",
    id: "00000000-0000-4000-8000-000000000002",
    labelAttributeId: null,
    labelPlural: "Things",
    labelSingular: "Thing",
    origin: "introspected",
    position: 0,
    primaryKey: ["id"],
    slug: "things",
    sourceSchema: "public",
    sourceTable: "things",
  };
  const described = (attribute: AttributeRow) =>
    describeAttribute(toAttribute(attribute, object), new Map(), "full");

  test("a key column is created with its record, then fixed", () => {
    const key = described(row({ isNullable: false, isPrimaryKey: true }));
    assert.equal(key.createOnly, true);
    assert.equal(key.readOnly, undefined);
    assert.equal(key.required, true);
  });

  test("a missing column is read-only, unsortable and unfiltered", () => {
    const gone = described(row({ drift: "missing" }));
    assert.equal(gone.missing, true);
    assert.equal(gone.readOnly, true);
    assert.equal(gone.sortable, false);
    assert.equal(gone.filter, undefined);
  });

  test("a reference filters by record ids", () => {
    assert.equal(described(row({ type: "record_reference" })).filter, "reference");
  });
});

const FIXTURE = (S: string) => `
CREATE TABLE ${S}.owners (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE ${S}.items (
  id int PRIMARY KEY,
  name text NOT NULL,
  meta jsonb,
  owner_id int REFERENCES ${S}.owners (id)
);
INSERT INTO ${S}.owners VALUES (1, 'Zed'), (2, 'Amy');
INSERT INTO ${S}.items VALUES (1, 'b', '{"n": 2}', 2), (2, 'a', '{"n": 1}', 1);
`;

describe("the record service does what attributes report", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  const workspace = () => fixture.owner.workspace;

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE, ["owners", "items"]);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("records sort by every attribute reported sortable, and by no other", async () => {
    const items = await getObject(workspace(), "items");
    // A field stored in dataembed: filterable, not sortable.
    await createAttribute(workspace(), {
      config: {},
      label: "Note",
      object: items.object.id,
      type: "text",
    });
    const { attributes } = await getObject(workspace(), "items");
    const sortedBy = (attributeId: string) =>
      listRecords(workspace(), { object: "items", sorts: [{ attributeId, direction: "asc" }] });
    await Promise.all(
      attributes.map((attribute) =>
        attribute.sortable
          ? sortedBy(attribute.id)
          : assert.rejects(sortedBy(attribute.id), hasCode("BAD_REQUEST")),
      ),
    );
    const sortable = attributes.filter((attribute) => attribute.sortable).map(({ slug }) => slug);
    // The JSON column and the reference (its foreign key) aren't sortable.
    assert.deepEqual(sortable.toSorted(), ["id", "name"]);
  });

  test("a JSON column reported writable takes a JSON value; its key doesn't change", async () => {
    const { attributes } = await getObject(workspace(), "items");
    const meta = attributes.find((attribute) => attribute.slug === "meta");
    const key = attributes.find((attribute) => attribute.isPrimaryKey);
    assert.ok(meta && key);
    assert.deepEqual(meta.writable, { create: true, update: true });
    await updateRecord(workspace(), {
      object: "items",
      recordId: "1",
      values: { [meta.id]: { n: 3, tags: ["x"] } },
    });
    const { record } = await getRecord(workspace(), { object: "items", recordId: "1" });
    assert.deepEqual(record.values[meta.id], { n: 3, tags: ["x"] });
    assert.deepEqual(key.writable, { create: true, update: false });
    await assert.rejects(
      updateRecord(workspace(), { object: "items", recordId: "1", values: { [key.id]: 9 } }),
      hasCode("BAD_REQUEST", /part of the record's key/u),
    );
  });
});
