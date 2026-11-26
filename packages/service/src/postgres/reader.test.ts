import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import postgres from "postgres";

import { toDataSourceError } from "./driver-error";
import { connectionError, permissionError, queryError, replicaError, timeoutError } from "./errors";
import type { Operations } from "./operation";
import { createPostgresReader } from "./reader";
import type { Transaction } from "./transaction";

const target: Operations["target"] = {
  forget: () => null,
  driver: () => Promise.reject(new Error("These operations have no driver.")),
};

const replica = (accessMode: AccessMode) => {
  const tx: Transaction = {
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
    read: (work) => work(tx),
    run: (work) => (accessMode === "read_only" ? work(tx) : Promise.reject(replicaError())),
    target,
  } satisfies Operations;
};

const failing = (cause: unknown) =>
  ({
    options: { accessMode: "read_write", statementTimeoutMs: 5000 },
    read: () => Promise.reject(cause),
    run: () => Promise.reject(cause),
    target,
  }) satisfies Operations;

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
      // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
      const result = await createPostgresReader(failing(cause)).test();
      assert.deepEqual(result, { kind, message, ok: false });
    }
  });

  test("a server older than PostgreSQL 12 is named as unsupported", async () => {
    const unknownSetting = Object.assign(
      new postgres.PostgresError('unrecognized configuration parameter "tcp_user_timeout"'),
      { code: "42704" },
    );

    for (const cause of [unknownSetting, toDataSourceError(unknownSetting)]) {
      // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
      const result = await createPostgresReader(failing(cause)).test();
      assert.deepEqual(result, {
        kind: "unknown",
        message: "Dataembed needs PostgreSQL 12 or later.",
        ok: false,
      });
    }
  });

  test("a failure never shows raw error text", async () => {
    for (const cause of [new Error("password=hunter2 host=10.0.0.5"), "password=hunter2"]) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      const result = await createPostgresReader(failing(cause)).test();
      assert.deepEqual(result, {
        kind: "unknown",
        message: "Couldn't connect to the database.",
        ok: false,
      });
    }
  });
});
