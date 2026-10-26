import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { walkProcedureContractsSync } from "@orpc/server";

import { contract } from "@repo/contract";

import { isWriteProcedure, READ_PROCEDURES, WRITE_PROCEDURES } from "./procedure-kind";

/** Every procedure's dotted path in the contract. */
const procedurePaths = (): string[] => {
  const paths: string[] = [];
  walkProcedureContractsSync(contract, (_procedure, path) => {
    paths.push(path.join("."));
  });
  return paths;
};

describe("procedure kinds", () => {
  const paths = procedurePaths();

  test("the contract has procedures to classify", () => {
    assert.ok(paths.includes("records.list"));
    assert.ok(paths.includes("records.updateMany"));
  });

  test("every procedure is either a read or a write, never both", () => {
    for (const path of paths) {
      const read = READ_PROCEDURES.has(path);
      const write = WRITE_PROCEDURES.has(path);
      assert.ok(read !== write, `classify ${path} in READ_PROCEDURES or WRITE_PROCEDURES`);
    }
  });

  test("neither set names a procedure the contract doesn't have", () => {
    for (const path of [...READ_PROCEDURES, ...WRITE_PROCEDURES]) {
      assert.ok(paths.includes(path), `${path} isn't in the contract`);
    }
  });

  test("isWriteProcedure", () => {
    assert.equal(isWriteProcedure(["workspace", "get"]), false);
    assert.equal(isWriteProcedure(["records", "list"]), false);
    assert.equal(isWriteProcedure(["records", "updateMany"]), true);
    assert.equal(isWriteProcedure(["attributes", "update"]), true);
    // Unknown: assumed to change something.
    assert.equal(isWriteProcedure(["records", "somethingNew"]), true);
  });
});
