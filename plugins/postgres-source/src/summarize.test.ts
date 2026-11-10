import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";

import { summarize } from "./summarize";

const source = (connection: DataSource["connection"]): DataSource => ({
  accessMode: "read_only",
  checkedAt: "2026-01-01T00:00:00.000Z",
  connection,
  createdAt: "2026-01-01T00:00:00.000Z",
  health: { state: "ok" },
  id: "ds_1",
  introspectedAt: null,
  name: "Production",
  objectCount: 0,
  sample: null,
  schemas: ["public"],
  secretsSet: true,
});

describe("summarize", () => {
  test("says where the database is: user@host:port/database", () => {
    assert.equal(
      summarize(
        source({
          ca: null,
          database: "crm",
          host: "db.example.com",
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
