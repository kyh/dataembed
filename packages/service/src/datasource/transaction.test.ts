import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AccessMode } from "@repo/contract/data-source/data-source-schema";

import { runTransaction } from "./transaction";

const withCode = (code: string, message: string) => Object.assign(new Error(message), { code });

// A server that refuses BEGIN itself, before any statement of the work is sent.
const refusingBegin = (cause: Error) => ({ begin: () => Promise.reject(cause) });

const attempt = (accessMode: AccessMode, cause: Error) =>
  runTransaction(refusingBegin(cause), { accessMode, statementTimeoutMs: 5000 }, () =>
    Promise.resolve(null),
  );

describe("runTransaction", () => {
  test("a write on a server in recovery is refused as read-only, saying it is a replica", async () => {
    await assert.rejects(
      attempt(
        "read_write",
        withCode("0A000", "cannot set transaction read-write mode during recovery"),
      ),
      { code: "read_only", message: /replica/u, name: "DataSourceError" },
    );
  });

  test("any other refused BEGIN keeps its own meaning", async () => {
    await assert.rejects(attempt("read_write", withCode("ECONNREFUSED", "connect ECONNREFUSED")), {
      code: "connection",
      name: "DataSourceError",
    });
  });
});
