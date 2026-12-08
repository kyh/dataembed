import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ddlRightsMessage, ddlRightsOf } from "./ddl-rights.ts";

const NONE = {
  createsDatabases: false,
  createsRoles: false,
  createsSchemas: false,
  creatableSchemas: [],
  ownedOtherCount: 0,
  ownedSchemas: [],
  ownedTableCount: 0,
  ownedTables: [],
  ownsDatabase: false,
  superuser: false,
};

describe("what a role could do to the schema", () => {
  test("a role with rows to read and write, and nothing else, could do nothing", () => {
    assert.deepEqual(ddlRightsOf(NONE), []);
  });

  test("a superuser is said to be one, and nothing more", () => {
    assert.deepEqual(ddlRightsOf({ ...NONE, createsRoles: true, superuser: true }), [
      "is a superuser",
    ]);
  });

  test("a few of an owner's rights are named, each naming a few of its objects and counting the rest", () => {
    const found = ddlRightsOf({
      ...NONE,
      creatableSchemas: ["public"],
      ownedOtherCount: 1,
      ownedSchemas: ["public", "sales"],
      ownedTableCount: 5,
      ownedTables: ["public.a", "public.b", "sales.c"],
      ownsDatabase: true,
    });

    assert.equal(found.length, 5);
    assert.equal(
      ddlRightsMessage(found),
      "This user can change the schema: it owns the database, owns schemas public and sales and owns tables public.a, public.b, sales.c and 2 more, among other rights. Dataembed reads and writes rows, never the schema, so it connects only as a role that can't.",
    );
  });
});
