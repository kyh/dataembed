import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import postgres from "postgres";

import { toDataSourceError } from "./driver-error.ts";
import {
  connectionError,
  permissionError,
  queryError,
  replicaError,
  timeoutError,
} from "./errors.ts";
import type { Operations } from "./operation.ts";
import { createPostgresReader } from "./reader.ts";
import type { Transaction } from "./transaction.ts";

const target: Operations["target"] = {
  driver: async () => await Promise.reject(new Error("These operations have no driver.")),
};

const NO_RIGHTS = JSON.stringify({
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
});

const replica = (accessMode: AccessMode) => {
  const tx: Transaction = {
    execute: async () => await Promise.resolve(0),
    query: async () =>
      await Promise.resolve([
        { bypasses_rls: "false", in_recovery: "true", rights: NO_RIGHTS, version: "160015" },
      ]),
  };

  return {
    options: { accessMode, statementTimeoutMs: 5000 },
    read: async (work) => await work(tx),
    run: async (work) =>
      accessMode === "read_only" ? await work(tx) : await Promise.reject(replicaError()),
    target,
  } satisfies Operations;
};

const failing = (cause: unknown) =>
  ({
    options: { accessMode: "read_write", statementTimeoutMs: 5000 },
    read: () => {
      throw cause;
    },
    run: () => {
      throw cause;
    },
    target,
  }) satisfies Operations;

const warningsOnReplica = async (accessMode: AccessMode) => {
  const result = await createPostgresReader(replica(accessMode)).test();
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(result.server, "PostgreSQL 16.15");

  return result.warnings.map((warning) => warning.code);
};

describe("test()", () => {
  test("a replica connects under every access mode, and the ones that write are warned", async () => {
    assert.deepEqual(await warningsOnReplica("read_only"), []);
    assert.deepEqual(await warningsOnReplica("read_write"), ["read_only_server"]);
  });

  test("a failure is named by what failed: a connection's own kind, a missing privilege, a timeout", async () => {
    const cases: [unknown, string, string][] = [
      [connectionError("blocked_host", "No."), "blocked_host", "No."],
      [permissionError(), "permission", "The database user is not allowed to do this."],
      [timeoutError(), "timeout", "The database took too long to respond."],
      [queryError(), "unknown", "Couldn't connect to the database."],
    ];

    await runInOrder(cases, async ([cause, kind, message]) => {
      const result = await createPostgresReader(failing(cause)).test();
      assert.deepEqual(result, { kind, message, ok: false });
    });
  });

  test("a server older than PostgreSQL 12 is named as unsupported", async () => {
    const unknownSetting = Object.assign(
      new postgres.PostgresError('unrecognized configuration parameter "tcp_user_timeout"'),
      { code: "42704" },
    );

    await runInOrder([unknownSetting, toDataSourceError(unknownSetting)], async (cause) => {
      const result = await createPostgresReader(failing(cause)).test();
      assert.deepEqual(result, {
        kind: "unknown",
        message: "Dataembed needs PostgreSQL 12 or later.",
        ok: false,
      });
    });
  });

  test("a failure never shows raw error text", async () => {
    await runInOrder(
      [new Error("password=hunter2 host=10.0.0.5"), "password=hunter2"],
      async (cause) => {
        const result = await createPostgresReader(failing(cause)).test();
        assert.deepEqual(result, {
          kind: "unknown",
          message: "Couldn't connect to the database.",
          ok: false,
        });
      },
    );
  });
});
