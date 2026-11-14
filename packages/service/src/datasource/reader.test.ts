import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AccessMode } from "@repo/contract/data-source/data-source-schema";

import { connectionError, permissionError, queryError, timeoutError } from "./errors";
import type { Operations } from "./operation";
import { createPostgresReader } from "./reader";
import type { TransactionScope } from "./transaction";

const target: Operations["target"] = {
  forget: () => null,
  pool: () => Promise.reject(new Error("These operations have no pool.")),
};

// The suite's database is a primary, and no hot standby can be built beside it, so this one
// answers by hand as a real one did (PostgreSQL 16): it refuses `BEGIN READ WRITE` (0A000, "cannot
// set transaction read-write mode during recovery"), runs READ ONLY transactions, and says it is
// in recovery.
const replica = (accessMode: AccessMode): Operations => {
  const scope: TransactionScope = {
    execute: () => Promise.resolve(0),
    query: ({ text }) =>
      Promise.resolve(
        text.includes("has_schema_privilege")
          ? [{ can_create: "true" }]
          : [{ in_recovery: "true", overprivileged: "false", version: "160015" }],
      ),
  };
  return {
    options: { accessMode, statementTimeoutMs: 5000 },
    read: (work) => work(scope),
    run: (work) =>
      accessMode === "read_only"
        ? work(scope)
        : Promise.reject(queryError("This table or view does not support this change.")),
    target,
  };
};

const failing = (cause: unknown): Operations => ({
  options: { accessMode: "read_write", statementTimeoutMs: 5000 },
  read: () => Promise.reject(cause),
  run: () => Promise.reject(cause),
  target,
});

const warningsOnReplica = async (accessMode: AccessMode) => {
  const result = await createPostgresReader(replica(accessMode)).test(["public"]);
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(result.server, "PostgreSQL 16.15");
  return result.warnings.map((warning) => warning.code);
};

describe("test()", () => {
  test("a replica connects under every access mode, and the ones that write are warned", async () => {
    assert.deepEqual(await warningsOnReplica("read_only"), []);
    assert.deepEqual(await warningsOnReplica("read_write"), ["read_only_server"]);
    assert.deepEqual(await warningsOnReplica("schema_write"), ["read_only_server"]);
  });

  test("a failure is named by what failed: a connection's own kind, a missing privilege, a timeout", async () => {
    const cases: [unknown, string, string][] = [
      [connectionError("blocked_host", "No."), "blocked_host", "No."],
      [permissionError(), "permission", "The database user is not allowed to do this."],
      [timeoutError(), "timeout", "The database took too long to respond."],
      [queryError(), "unknown", "Couldn't connect to the database."],
    ];
    for (const [cause, kind, message] of cases) {
      const result = await createPostgresReader(failing(cause)).test();
      assert.deepEqual(result, { kind, message, ok: false });
    }
  });

  test("a failure never shows raw error text", async () => {
    for (const cause of [new Error("password=hunter2 host=10.0.0.5"), "password=hunter2"]) {
      const result = await createPostgresReader(failing(cause)).test();
      assert.deepEqual(result, {
        kind: "unknown",
        message: "Couldn't connect to the database.",
        ok: false,
      });
    }
  });
});
