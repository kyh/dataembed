import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import { generateOpenAPISpec } from "./openapi-spec";

const operationSchema = z.object({
  description: z.string().min(1),
  operationId: z.string().min(1),
  security: z.array(z.record(z.string(), z.array(z.string()))).optional(),
  summary: z.string().min(1),
});

const specSchema = z.object({
  paths: z.record(z.string(), z.record(z.string(), operationSchema)),
  servers: z.array(z.object({ url: z.string() })),
});

describe("OpenAPI spec", async () => {
  // Parsing is the assertion that every operation carries an id, a summary and a description.
  const spec = specSchema.parse(await generateOpenAPISpec());
  const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
    Object.values(item).map((operation) => ({ operation, path })),
  );

  test("serves every procedure from the /api/v1 server", () => {
    assert.deepEqual(
      spec.servers.map((server) => server.url),
      ["https://www.dataembed.com/api/v1"],
    );
    assert.ok(operations.some(({ path }) => path === "/search/createSession"));
    assert.ok(operations.length >= 10, `expected >= 10, got ${operations.length}`);
  });

  test("gives every operation a unique id", () => {
    const ids = operations.map(({ operation }) => operation.operationId);
    assert.equal(new Set(ids).size, ids.length);
  });

  test("marks only the session-bound operations as needing the cookie", () => {
    const secured = operations
      .filter(({ operation }) => operation.security !== undefined)
      .map(({ path }) => path)
      .toSorted();
    assert.deepEqual(secured, ["/search/claimSessions", "/search/listSessions"]);
  });
});
