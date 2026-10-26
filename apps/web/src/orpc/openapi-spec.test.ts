import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import { siteConfig } from "@/lib/site-config";

import { generateOpenAPISpec } from "./openapi-spec";

const operationSchema = z.object({
  description: z.string().min(1).optional(),
  operationId: z.string().min(1),
  security: z.array(z.record(z.string(), z.array(z.string()))).optional(),
  summary: z.string().min(1),
});

const specSchema = z.object({
  components: z.object({
    securitySchemes: z.record(
      z.string(),
      z.object({
        description: z.string().optional(),
        in: z.string().optional(),
        name: z.string().optional(),
        scheme: z.string().optional(),
        type: z.string(),
      }),
    ),
  }),
  externalDocs: z.object({ url: z.string() }),
  info: z.object({ contact: z.object({ url: z.string() }), description: z.string() }),
  paths: z.record(z.string(), z.record(z.string(), operationSchema)),
  security: z.array(z.record(z.string(), z.array(z.string()))),
  servers: z.array(z.object({ url: z.string() })),
});

describe("OpenAPI spec", async () => {
  // Parsing is the assertion that every operation carries an id and a summary.
  const spec = specSchema.parse(await generateOpenAPISpec());
  const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
    Object.values(item).map((operation) => ({ operation, path })),
  );

  test("serves every procedure from the /api/v1 server of the deployment serving it", () => {
    assert.deepEqual(
      spec.servers.map((server) => server.url),
      ["/api/v1"],
    );
    // Links out of the document are absolute URIs (OpenAPI's `format: uri`).
    assert.equal(spec.externalDocs.url, `${siteConfig.url}/docs/api`);
    assert.equal(spec.info.contact.url, `${siteConfig.url}/contact`);
    assert.ok(URL.canParse(spec.externalDocs.url));
    assert.ok(URL.canParse(spec.info.contact.url));
    for (const path of ["/records/list", "/records/create", "/objects/get", "/plugins/runAction"]) {
      assert.ok(
        operations.some((operation) => operation.path === path),
        path,
      );
    }
  });

  test("gives every operation a unique id", () => {
    const ids = operations.map(({ operation }) => operation.operationId);
    assert.equal(new Set(ids).size, ids.length);
  });

  test("accepts a workspace API key or the session cookie, and says how scopes work", () => {
    assert.equal(spec.components.securitySchemes.apiKey?.scheme, "bearer");
    assert.equal(spec.components.securitySchemes.apiKey?.type, "http");
    assert.deepEqual(
      {
        in: spec.components.securitySchemes.sessionCookie?.in,
        name: spec.components.securitySchemes.sessionCookie?.name,
        type: spec.components.securitySchemes.sessionCookie?.type,
      },
      { in: "cookie", name: "__Secure-better-auth.session_token", type: "apiKey" },
    );
    // Plain-http local development drops the `__Secure-` prefix.
    assert.match(
      spec.components.securitySchemes.sessionCookie?.description ?? "",
      /plain-http local development uses `better-auth\.session_token`/u,
    );
    assert.deepEqual(spec.security, [{ apiKey: [] }, { sessionCookie: [] }]);
    assert.match(spec.info.description, /Authorization: Bearer de_/u);
    assert.match(spec.info.description, /records:write/u);
    assert.doesNotMatch(spec.info.description, /there are no API keys/u);
  });

  test("marks the operations only a signed-in person may call as needing the cookie", () => {
    const sessionOnly = operations
      .filter(({ operation }) => operation.security !== undefined)
      .map(({ path }) => path.split("/")[1])
      .filter((namespace, index, all) => all.indexOf(namespace) === index);
    assert.deepEqual(sessionOnly.toSorted(), [
      "agent",
      "ai",
      "apiKeys",
      "dataSources",
      "plugins",
      "workspace",
    ]);
    for (const { operation, path } of operations) {
      if (operation.security) {
        assert.deepEqual(operation.security, [{ sessionCookie: [] }], path);
      }
    }
    const plugins = operations
      .filter(({ operation, path }) => path.startsWith("/plugins/") && operation.security)
      .map(({ path }) => path)
      .toSorted();
    assert.deepEqual(plugins, ["/plugins/setEnabled", "/plugins/updateSettings"]);
    // The team is a person's; the workspace itself (`workspace.get`) takes either credential.
    const team = operations
      .filter(({ operation, path }) => path.startsWith("/workspace/") && operation.security)
      .map(({ path }) => path)
      .toSorted();
    assert.deepEqual(team, [
      "/workspace/invitation",
      "/workspace/invitations",
      "/workspace/list",
      "/workspace/members",
    ]);
  });
});
