import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";

import { summarize } from "./summarize";

const source = (connection: DataSource["connection"]): DataSource => ({
  accessMode: "read_only",
  checkedAt: null,
  connection,
  createdAt: "2026-01-01T00:00:00.000Z",
  id: "ds_1",
  introspectedAt: null,
  kind: "postgres",
  lastError: null,
  name: "Production",
  objectCount: 0,
  pendingWrites: 0,
  schemas: ["public"],
  secretsSet: true,
  status: "ok",
});

describe("summarize", () => {
  test("says where the database is: user@host:port/database", () => {
    assert.equal(
      summarize(
        source({
          ca: null,
          database: "crm",
          host: "db.example.com",
          kind: "postgres",
          port: 6543,
          sslMode: "verify-full",
          username: "reader",
        }),
      ),
      "reader@db.example.com:6543/crm",
    );
  });

  test("says nothing to a viewer the server doesn't show the connection to", () => {
    assert.equal(summarize(source(null)), null);
  });
});
