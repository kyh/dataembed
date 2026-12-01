import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import { RELATION_KINDS } from "@repo/contract/data-source/data-source-schema";
import type { CrmObject, RecordWrite } from "@repo/contract/object/object-schema";
import { crmObjectSchema, writeRefusalOf } from "@repo/contract/object/object-schema";

import type { FieldRow } from "../field/field-dto.ts";
import { toField } from "../field/field-dto.ts";
import { getRecord, listRecords, updateRecords } from "../record/records.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode, tableChanged } from "../testing/errors.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { describeField } from "../workspace/describe.ts";
import {
  assertCan,
  capabilitiesOf,
  columnsRefusalOf,
  takesColumnsOf,
  valueWriteRefusal,
  writeAccessOf,
} from "./capabilities.ts";
import { getObject } from "./objects.ts";

const row = (patch: Partial<FieldRow> = {}) =>
  ({
    sourceColumn: "name",
    config: {},
    createdAt: new Date(0),
    description: null,
    missing: false,
    hasDefault: false,
    id: "00000000-0000-4000-8000-000000000001",
    isArray: false,
    hidden: false,
    nullable: true,
    readOnly: false,
    label: "Name",
    labelKey: "name",
    objectId: "00000000-0000-4000-8000-000000000002",
    position: 0,
    slug: "name",
    sourceType: "text",
    type: "text",
    updatedAt: new Date(0),
    workspaceId: "workspace",
    ...patch,
  }) satisfies FieldRow;

type ObjectFacts = Parameters<typeof writeAccessOf>[0];

const facts = (patch: Partial<ObjectFacts> = {}) =>
  ({
    deleteGranted: true,
    insertGranted: true,
    updateGranted: true,
    missing: false,
    labelPlural: "Deals",
    keyColumns: ["id"],
    relationKind: "table",
    sourceSchema: "public",
    sourceTable: "deals",
    ...patch,
  }) satisfies ObjectFacts;

const accessOf = (patch: Partial<ObjectFacts> = {}, accessMode: AccessMode = "read_write") =>
  writeAccessOf(facts(patch), { accessMode });

type ObjectAccess = Pick<CrmObject, "keyColumns" | "writeAccess">;

const writable: ObjectAccess = { keyColumns: ["id"], writeAccess: accessOf() };

const readOnlySource: ObjectAccess = {
  keyColumns: ["id"],
  writeAccess: accessOf({}, "read_only"),
};

const keyless: ObjectAccess = { keyColumns: null, writeAccess: accessOf({ keyColumns: null }) };

const writes = (field: FieldRow, object: ObjectAccess) => capabilitiesOf(field, object).writable;

const WRITES: readonly RecordWrite[] = ["create", "update", "delete"];
const NO_GRANTS = { deleteGranted: false, insertGranted: false, updateGranted: false };

const reasonsOf = (access: CrmObject["writeAccess"]) =>
  WRITES.map((write) => {
    const answer = access[write];

    return answer.allowed ? "allowed" : answer.reason;
  });

const GRANT_SETS = [false, true].flatMap((deleteGranted) =>
  [false, true].flatMap((insertGranted) =>
    [false, true].map((updateGranted) => ({ deleteGranted, insertGranted, updateGranted })),
  ),
);

const GRANTED = {
  create: "insertGranted",
  delete: "deleteGranted",
  update: "updateGranted",
} as const satisfies Record<RecordWrite, keyof ObjectFacts>;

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
        !object.missing &&
          object.keyColumns !== null &&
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
    const access = accessOf({ missing: true });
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
    assert.deepEqual(reasonsOf(accessOf({ keyColumns: null })), ["no_key", "no_key", "no_key"]);
    assert.deepEqual(
      reasonsOf(accessOf({ deleteGranted: false, updateGranted: false, keyColumns: null })),
      ["no_key", "no_key", "no_key"],
    );
  });

  test("a keyless view granted nothing is told to grant, not to set a key", () => {
    const refusal = writeRefusalOf(
      accessOf({ ...NO_GRANTS, keyColumns: null, relationKind: "view" }),
    );

    assert.equal(refusal?.reason, "not_permitted");
    assert.match(
      refusal?.message ?? "",
      /add, edit or delete rows in public\.deals \(or the view isn't updatable\)/u,
    );
  });

  test("a write the database doesn't grant is refused alone, and named", () => {
    const access = accessOf({ deleteGranted: false });
    assert.deepEqual(reasonsOf(access), ["allowed", "allowed", "not_permitted"]);
    const message = writeRefusalOf(access)?.message ?? "";
    assert.match(message, /let dataembed's user delete rows in public\.deals:/u);
    assert.doesNotMatch(message, /add|edit|view/u);
  });

  test("the first fact in order wins", () => {
    const pairs: [Partial<ObjectFacts>, AccessMode, string][] = [
      [{ missing: true, relationKind: "foreign_table" }, "read_write", "table_missing"],
      [{ relationKind: "foreign_table" }, "read_only", "relation_read_only"],
      [NO_GRANTS, "read_only", "source_read_only"],
      [{ keyColumns: null }, "read_only", "source_read_only"],
      [{ ...NO_GRANTS, keyColumns: null }, "read_write", "not_permitted"],
    ];

    for (const [patch, mode, reason] of pairs) {
      assert.equal(writeRefusalOf(accessOf(patch, mode))?.reason, reason, JSON.stringify(patch));
    }
  });

  test("every combination of facts gives a coherent answer", () => {
    const combinations = [false, true].flatMap((missing) =>
      RELATION_KINDS.flatMap((relationKind) =>
        [["id"], null].flatMap((keyColumns) =>
          GRANT_SETS.map((grants) => facts({ ...grants, keyColumns, missing, relationKind })),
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
      [{ missing: true }, "schema_write", "table_missing"],
    ];

    for (const [patch, accessMode, refusal] of cases) {
      assert.equal(columnsRefusalOf(facts(patch), { accessMode }), refusal);
      assert.equal(takesColumnsOf(facts(patch), { accessMode }), refusal === null);
    }
  });

  test("a table that is gone says so first, then a relation that is no table", () => {
    const goneView = facts({ missing: true, relationKind: "view" });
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
    assert.doesNotThrow(() => {
      assertCan(objectWith({}), "create");
    });
  });

  test("a gone table is table-changed, so the client reads its objects again", () => {
    assert.throws(() => {
      assertCan(objectWith({ missing: true }), "create");
    }, tableChanged());
  });

  test("a keyless object is a bad request; the other refusals are forbidden", () => {
    assert.throws(() => {
      assertCan(objectWith({ keyColumns: null }), "update");
    }, hasCode("BAD_REQUEST"));

    const forbidden: [Partial<ObjectFacts>, AccessMode][] = [
      [{ relationKind: "foreign_table" }, "read_write"],
      [{}, "read_only"],
      [{ deleteGranted: false }, "read_write"],
    ];

    for (const [patch, mode] of forbidden) {
      assert.throws(() => {
        assertCan(objectWith(patch, mode), "delete");
      }, hasCode("FORBIDDEN"));
    }
  });

  test("the refusal names the write and why", () => {
    assert.throws(
      () => {
        assertCan(objectWith({}, "read_only"), "create");
      },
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
    const key = row({ sourceColumn: "id" });
    assert.deepEqual(writes(key, writable), { create: true, update: false });
    assert.match(valueWriteRefusal(key, writable, "update") ?? "", /part of the record's key/u);
  });

  test("read-only and missing columns take no writes", () => {
    for (const patch of [{ readOnly: true }, { missing: true }]) {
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

    assert.equal(capabilitiesOf(row({ missing: true }), writable).sortable, false);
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
    assert.equal(capabilitiesOf(row({ missing: true }), writable).filterVariant, null);
    assert.equal(capabilitiesOf(row({ type: "gone/type" }), writable).filterVariant, null);
  });
});

describe("what agents are told", () => {
  const object: CrmObject = {
    approxRecords: null,
    dataSourceId: "00000000-0000-4000-8000-000000000003",
    description: null,
    icon: "box",
    id: "00000000-0000-4000-8000-000000000002",
    hidden: false,
    labelFieldId: null,
    labelPlural: "Things",
    labelSingular: "Thing",
    missing: false,
    position: 0,
    keyColumns: ["id"],
    slug: "things",
    sourceSchema: "public",
    sourceTable: "things",
    takesColumns: false,
    writeAccess: writable.writeAccess,
  };

  const described = (field: FieldRow) => describeField(toField(field, object), new Map(), "full");

  test("a key column is created with its record, then fixed, and needed unless it has a default", () => {
    const key = described(row({ sourceColumn: "id", nullable: false }));
    assert.equal(key.createOnly, true);
    assert.equal(key.readOnly, undefined);
    assert.equal(key.required, true);
    const generated = described(row({ sourceColumn: "id", hasDefault: true, nullable: false }));
    assert.equal(generated.required, undefined);
  });

  test("a column a create can't write isn't required, though it takes no null", () => {
    assert.equal(described(row({ nullable: false, readOnly: true })).required, undefined);
    assert.equal(described(row({ missing: true, nullable: false })).required, undefined);
  });

  test("a missing column is read-only, unsortable and unfiltered", () => {
    const gone = described(row({ missing: true }));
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

describe("the record service does what fields report", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  const workspace = () => fixture.owner.workspace;

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("records sort by every field reported sortable, and by no other", async () => {
    const { fields } = await getObject(workspace(), "items");

    const sortedBy = async (fieldId: string) =>
      await listRecords(workspace(), {
        object: "items",
        sorts: [{ field: fieldId, direction: "asc" }],
      });

    await Promise.all(
      fields.map(async (field) => {
        await (field.sortable
          ? sortedBy(field.id)
          : assert.rejects(sortedBy(field.id), hasCode("BAD_REQUEST")));
      }),
    );
    const sortable = fields.filter((field) => field.sortable).map(({ slug }) => slug);
    assert.deepEqual(sortable.toSorted(), ["id", "name"]);
  });

  test("a JSON column reported writable takes a JSON value; its key doesn't change", async () => {
    const { fields } = await getObject(workspace(), "items");
    const meta = fields.find((field) => field.slug === "meta");
    const key = fields.find((field) => field.isPrimaryKey);
    assert.ok(meta && key);
    assert.deepEqual(meta.writable, { create: true, update: true });
    await updateRecords(workspace(), {
      object: "items",
      records: [{ recordId: "1", values: { [meta.id]: { n: 3, tags: ["x"] } } }],
    });
    const { record } = await getRecord(workspace(), { object: "items", recordId: "1" });
    assert.deepEqual(record.values[meta.id], { n: 3, tags: ["x"] });
    assert.deepEqual(key.writable, { create: true, update: false });
    await assert.rejects(
      updateRecords(workspace(), {
        object: "items",
        records: [{ recordId: "1", values: { [key.id]: 9 } }],
      }),
      hasCode("BAD_REQUEST", /part of the record's key/u),
    );
  });
});
