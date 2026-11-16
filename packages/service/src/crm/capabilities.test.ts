// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import { RELATION_KINDS } from "@repo/contract/data-source/data-source-schema";
import type { CrmObject, ObjectCapability } from "@repo/contract/object/object-schema";
import { crmObjectSchema, writeRefusalOf } from "@repo/contract/object/object-schema";

import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode, tableChanged } from "../testing/errors";
import { closeTestPools } from "../testing/workspace-fixture";
import {
  assertCan,
  capabilitiesOf,
  columnsRefusalOf,
  takesColumnsOf,
  valueWriteRefusal,
  writeAccessOf,
} from "./capabilities";
import { describeAttribute } from "./describe";
import type { AttributeRow } from "./dto";
import { toAttribute } from "./dto";
import { getObject } from "./objects";
import { getRecord, listRecords, updateRecord } from "./records";

const row = (patch: Partial<AttributeRow> = {}): AttributeRow => ({
  columnName: "name",
  config: {},
  createdAt: new Date(0),
  description: null,
  drift: "ok",
  hasDefault: false,
  id: "00000000-0000-4000-8000-000000000001",
  isArray: false,
  isHidden: false,
  isNullable: true,
  isReadOnly: false,
  label: "Name",
  labelKey: "name",
  objectId: "00000000-0000-4000-8000-000000000002",
  organizationId: "org",
  position: 0,
  slug: "name",
  sourceType: "text",
  type: "text",
  updatedAt: new Date(0),
  ...patch,
});

type ObjectFacts = Parameters<typeof writeAccessOf>[0];

const facts = (patch: Partial<ObjectFacts> = {}): ObjectFacts => ({
  canDelete: true,
  canInsert: true,
  canUpdate: true,
  drift: "ok",
  labelPlural: "Deals",
  primaryKey: ["id"],
  relationKind: "table",
  sourceSchema: "public",
  sourceTable: "deals",
  ...patch,
});

const accessOf = (patch: Partial<ObjectFacts> = {}, accessMode: AccessMode = "read_write") =>
  writeAccessOf(facts(patch), { accessMode });

type ObjectAccess = Pick<CrmObject, "primaryKey" | "writeAccess">;

const writable: ObjectAccess = { primaryKey: ["id"], writeAccess: accessOf() };
const readOnlySource: ObjectAccess = {
  primaryKey: ["id"],
  writeAccess: accessOf({}, "read_only"),
};
const keyless: ObjectAccess = { primaryKey: null, writeAccess: accessOf({ primaryKey: null }) };

const writes = (attribute: AttributeRow, object: ObjectAccess) =>
  capabilitiesOf(attribute, object).writable;

const WRITES: readonly ObjectCapability[] = ["insert", "update", "delete"];
const NO_GRANTS = { canDelete: false, canInsert: false, canUpdate: false };

const reasonsOf = (access: CrmObject["writeAccess"]) =>
  WRITES.map((write) => {
    const answer = access[write];
    return answer.allowed ? "allowed" : answer.reason;
  });

const GRANT_SETS = [false, true].flatMap((canDelete) =>
  [false, true].flatMap((canInsert) =>
    [false, true].map((canUpdate) => ({ canDelete, canInsert, canUpdate })),
  ),
);

const GRANTED = {
  delete: "canDelete",
  insert: "canInsert",
  update: "canUpdate",
} as const satisfies Record<ObjectCapability, keyof ObjectFacts>;

/** Every refused write shares one refusal; an allowed one meets every condition; it parses. */
const assertCoherent = (object: ObjectFacts, accessMode: AccessMode) => {
  const access = writeAccessOf(object, { accessMode });
  const refused = WRITES.flatMap((write) => {
    const answer = access[write];
    return answer.allowed ? [] : [answer];
  });
  for (const answer of refused) {
    assert.deepEqual(answer, refused[0]);
  }
  for (const write of WRITES) {
    if (access[write].allowed) {
      assert.ok(
        object.drift === "ok" &&
          object.primaryKey !== null &&
          object.relationKind !== "foreign_table" &&
          object.relationKind !== "materialized_view" &&
          accessMode !== "read_only" &&
          object[GRANTED[write]],
      );
    }
  }
  assert.deepEqual(crmObjectSchema.shape.writeAccess.parse(access), access);
};

describe("writeAccessOf", () => {
  test("a keyed table on a read-write source with every grant takes every write", () => {
    const access = accessOf();
    assert.deepEqual(reasonsOf(access), ["allowed", "allowed", "allowed"]);
    assert.equal(writeRefusalOf(access), null);
  });

  test("a missing table reports no writes, whatever was granted", () => {
    const access = accessOf({ drift: "missing" });
    assert.deepEqual(reasonsOf(access), ["table_missing", "table_missing", "table_missing"]);
    assert.deepEqual(writeRefusalOf(access), {
      message:
        "The table public.deals is gone from its database: deals show again once a sync finds it.",
      reason: "table_missing",
    });
  });

  test("foreign tables and materialized views are never written, whatever is granted", () => {
    const foreign = writeRefusalOf(accessOf({ relationKind: "foreign_table" }));
    assert.equal(foreign?.reason, "relation_read_only");
    assert.match(foreign?.message ?? "", /public\.deals is a foreign table/u);
    const materialized = writeRefusalOf(accessOf({ relationKind: "materialized_view" }));
    assert.equal(materialized?.reason, "relation_read_only");
    assert.match(materialized?.message ?? "", /is a materialized view/u);
  });

  test("a read-only source and a keyless table refuse every write", () => {
    assert.deepEqual(reasonsOf(accessOf({}, "read_only")), [
      "source_read_only",
      "source_read_only",
      "source_read_only",
    ]);
    assert.deepEqual(reasonsOf(accessOf({ primaryKey: null })), ["no_key", "no_key", "no_key"]);
    assert.deepEqual(
      reasonsOf(accessOf({ canDelete: false, canUpdate: false, primaryKey: null })),
      ["no_key", "no_key", "no_key"],
    );
  });

  test("a keyless view granted nothing is told to grant, not to set a key", () => {
    const refusal = writeRefusalOf(
      accessOf({ ...NO_GRANTS, primaryKey: null, relationKind: "view" }),
    );
    assert.equal(refusal?.reason, "not_permitted");
    assert.match(
      refusal?.message ?? "",
      /add, edit or delete rows in public\.deals \(or the view isn't updatable\)/u,
    );
  });

  test("a write the database doesn't grant is refused alone, and named", () => {
    const access = accessOf({ canDelete: false });
    assert.deepEqual(reasonsOf(access), ["allowed", "allowed", "not_permitted"]);
    const message = writeRefusalOf(access)?.message ?? "";
    assert.match(message, /let dataembed's user delete rows in public\.deals:/u);
    assert.doesNotMatch(message, /add|edit|view/u);
  });

  test("the first fact in order wins", () => {
    const pairs: [Partial<ObjectFacts>, AccessMode, string][] = [
      [{ drift: "missing", relationKind: "foreign_table" }, "read_write", "table_missing"],
      [{ relationKind: "foreign_table" }, "read_only", "relation_read_only"],
      [NO_GRANTS, "read_only", "source_read_only"],
      [{ primaryKey: null }, "read_only", "source_read_only"],
      [{ ...NO_GRANTS, primaryKey: null }, "read_write", "not_permitted"],
    ];
    for (const [patch, mode, reason] of pairs) {
      assert.equal(writeRefusalOf(accessOf(patch, mode))?.reason, reason, JSON.stringify(patch));
    }
  });

  test("every combination of facts gives a coherent answer", () => {
    const combinations = (["ok", "missing"] as const).flatMap((drift) =>
      RELATION_KINDS.flatMap((relationKind) =>
        [["id"], null].flatMap((primaryKey) =>
          GRANT_SETS.map((grants) => facts({ ...grants, drift, primaryKey, relationKind })),
        ),
      ),
    );
    const modes: AccessMode[] = ["read_only", "read_write", "schema_write"];
    for (const object of combinations) {
      for (const mode of modes) {
        assertCoherent(object, mode);
      }
    }
    assert.equal(combinations.length * modes.length, 480);
  });
});

describe("columnsRefusalOf", () => {
  test("only a table still in a source that allows schema changes takes columns", () => {
    const cases: [Partial<ObjectFacts>, AccessMode, ReturnType<typeof columnsRefusalOf>][] = [
      [{}, "schema_write", null],
      [{ relationKind: "partitioned_table" }, "schema_write", null],
      [{}, "read_write", "schema_access"],
      [{ relationKind: "view" }, "schema_write", "not_a_table"],
      [{ drift: "missing" }, "schema_write", "table_missing"],
    ];
    for (const [patch, accessMode, refusal] of cases) {
      assert.equal(columnsRefusalOf(facts(patch), { accessMode }), refusal);
      assert.equal(takesColumnsOf(facts(patch), { accessMode }), refusal === null);
    }
  });

  test("a table that is gone says so first, then a relation that is no table", () => {
    const goneView = facts({ drift: "missing", relationKind: "view" });
    assert.equal(columnsRefusalOf(goneView, { accessMode: "read_only" }), "table_missing");
    const view = facts({ relationKind: "view" });
    assert.equal(columnsRefusalOf(view, { accessMode: "read_only" }), "not_a_table");
  });
});

const objectWith = (patch: Partial<ObjectFacts>, mode: AccessMode = "read_write") => ({
  labelPlural: "Deals",
  writeAccess: accessOf(patch, mode),
});

describe("assertCan", () => {
  test("an allowed write passes", () => {
    assert.doesNotThrow(() => assertCan(objectWith({}), "insert"));
  });

  test("a gone table is table-changed, so the client reads its objects again", () => {
    assert.throws(() => assertCan(objectWith({ drift: "missing" }), "insert"), tableChanged());
  });

  test("a keyless object is a bad request; the other refusals are forbidden", () => {
    assert.throws(
      () => assertCan(objectWith({ primaryKey: null }), "update"),
      hasCode("BAD_REQUEST"),
    );
    const forbidden: [Partial<ObjectFacts>, AccessMode][] = [
      [{ relationKind: "foreign_table" }, "read_write"],
      [{}, "read_only"],
      [{ canDelete: false }, "read_write"],
    ];
    for (const [patch, mode] of forbidden) {
      assert.throws(() => assertCan(objectWith(patch, mode), "delete"), hasCode("FORBIDDEN"));
    }
  });

  test("the refusal names the write and why", () => {
    assert.throws(
      () => assertCan(objectWith({}, "read_only"), "insert"),
      hasCode(
        "FORBIDDEN",
        "Records of Deals can't be created. Its data source is connected read-only: an admin allows writes in Settings → Data sources.",
      ),
    );
  });
});

describe("writable", () => {
  test("JSON and reference columns are written like any other column", () => {
    assert.deepEqual(writes(row({ type: "json" }), writable), { create: true, update: true });
    assert.deepEqual(writes(row({ type: "record_reference" }), writable), {
      create: true,
      update: true,
    });
  });

  test("a key column is set when a record is created, never changed after", () => {
    const key = row({ columnName: "id" });
    assert.deepEqual(writes(key, writable), { create: true, update: false });
    assert.match(valueWriteRefusal(key, writable, "update") ?? "", /part of the record's key/u);
  });

  test("read-only and missing columns take no writes", () => {
    for (const patch of [{ isReadOnly: true }, { drift: "missing" as const }]) {
      assert.deepEqual(writes(row(patch), writable), { create: false, update: false });
    }
  });

  test("columns follow the object's access: a read-only source or keyless object takes none", () => {
    assert.deepEqual(writes(row(), readOnlySource), { create: false, update: false });
    assert.deepEqual(writes(row(), keyless), { create: false, update: false });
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
    assert.equal(capabilitiesOf(row({ drift: "missing" }), writable).sortable, false);
  });

  test("filters run with the field type's variant, on a keyless object too", () => {
    assert.equal(
      capabilitiesOf(row({ type: "multi_select" }), writable).filterVariant,
      "multiSelect",
    );
    assert.equal(capabilitiesOf(row({ type: "json" }), writable).filterVariant, "none");
    assert.equal(capabilitiesOf(row({ type: "rating" }), keyless).filterVariant, "number");
  });

  test("a gone column and an unknown type can't be filtered", () => {
    assert.equal(capabilitiesOf(row({ drift: "missing" }), writable).filterVariant, null);
    assert.equal(capabilitiesOf(row({ type: "gone/type" }), writable).filterVariant, null);
  });
});

describe("what agents are told", () => {
  const object: CrmObject = {
    approxRows: null,
    dataSourceId: "00000000-0000-4000-8000-000000000003",
    description: null,
    icon: "box",
    id: "00000000-0000-4000-8000-000000000002",
    isHidden: false,
    labelAttributeId: null,
    labelPlural: "Things",
    labelSingular: "Thing",
    missing: false,
    position: 0,
    primaryKey: ["id"],
    slug: "things",
    sourceSchema: "public",
    sourceTable: "things",
    takesColumns: false,
    writeAccess: writable.writeAccess,
  };
  const described = (attribute: AttributeRow) =>
    describeAttribute(toAttribute(attribute, object), new Map(), "full");

  test("a key column is created with its record, then fixed, and needed unless it has a default", () => {
    const key = described(row({ columnName: "id", isNullable: false }));
    assert.equal(key.createOnly, true);
    assert.equal(key.readOnly, undefined);
    assert.equal(key.required, true);
    const generated = described(row({ columnName: "id", hasDefault: true, isNullable: false }));
    assert.equal(generated.required, undefined);
  });

  test("a column a create can't write isn't required, though it takes no null", () => {
    assert.equal(described(row({ isNullable: false, isReadOnly: true })).required, undefined);
    assert.equal(described(row({ drift: "missing", isNullable: false })).required, undefined);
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
    fixture = await createConnectedFixture(FIXTURE);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("records sort by every attribute reported sortable, and by no other", async () => {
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
