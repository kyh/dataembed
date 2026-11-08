import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import { SCOPES, scopeSchema } from "@repo/contract/access";
import { procedureAt } from "@repo/contract/agent-catalog";
import { actsInWorkspace } from "@repo/contract/base";

import { siteConfig } from "@/lib/site-config";

import { generateOpenAPISpec } from "./openapi-spec";

/** The fields a body must have, wherever its merged input schemas put them. */
const bodySchema = z.object({
  allOf: z.array(z.object({ required: z.array(z.string()).optional() })).optional(),
  required: z.array(z.string()).optional(),
});

const operationSchema = z.object({
  description: z.string().min(1).optional(),
  operationId: z.string().min(1),
  requestBody: z
    .object({ content: z.object({ "application/json": z.object({ schema: bodySchema }) }) })
    .optional(),
  responses: z.object({
    "200": z.object({
      content: z.object({
        "application/json": z.object({ schema: z.record(z.string(), z.unknown()) }).optional(),
      }),
    }),
  }),
  security: z.array(z.record(z.string(), z.array(z.string()))).optional(),
  summary: z.string().min(1),
  "x-dataembed-access": z.discriminatedUnion("callers", [
    z.strictObject({
      callers: z.literal("agents"),
      irreversible: z.boolean(),
      ownerOnly: z.boolean(),
      scope: scopeSchema,
    }),
    z.strictObject({ callers: z.literal("people"), irreversible: z.boolean() }),
    z.strictObject({ callers: z.literal("anyone"), irreversible: z.boolean() }),
  ]),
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

  const accessOf = (path: string) =>
    operations.find((operation) => operation.path === path)?.operation["x-dataembed-access"];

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

  test("a body names the workspace exactly when its procedure acts in one", () => {
    for (const { operation, path } of operations) {
      const body = operation.requestBody?.content["application/json"].schema;
      const required = [
        ...(body?.required ?? []),
        ...(body?.allOf ?? []).flatMap((part) => part.required ?? []),
      ];
      const [, namespace = "", procedure = ""] = path.split("/");
      assert.equal(
        required.includes("workspace"),
        actsInWorkspace(procedureAt([namespace, procedure])),
        path,
      );
    }
  });

  test("documents a typed 200 exactly when its procedure's output is a zod schema", () => {
    for (const { operation, path } of operations) {
      const [, namespace = "", procedure = ""] = path.split("/");
      const outputs = procedureAt([namespace, procedure])["~orpc"].outputSchemas ?? [];
      const body = operation.responses["200"].content["application/json"]?.schema ?? {};
      assert.equal(
        Object.keys(body).length > 0,
        outputs.every((schema) => schema instanceof z.ZodType),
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
    assert.match(
      spec.components.securitySchemes.sessionCookie?.description ?? "",
      /each call names the one it is for \(the body's `workspace`\)/u,
    );
    assert.deepEqual(spec.security, [{ apiKey: [] }, { sessionCookie: [] }]);
    assert.match(spec.info.description, /Authorization: Bearer de_/u);
    assert.match(spec.info.description, /x-dataembed-access/u);
    assert.match(spec.info.description, /names it in its body: `workspace`/u);
    assert.match(spec.components.securitySchemes.apiKey?.description ?? "", /`write` \(Write\)/u);
    assert.doesNotMatch(spec.info.description, /there are no API keys/u);
  });

  test("says what each operation needs, and the scopes a key can hold", () => {
    assert.deepEqual(accessOf("/records/list"), {
      callers: "agents",
      irreversible: false,
      ownerOnly: false,
      scope: "read",
    });
    assert.deepEqual(accessOf("/dataSources/updateConnection"), {
      callers: "agents",
      irreversible: true,
      ownerOnly: false,
      scope: "admin",
    });
    assert.deepEqual(accessOf("/workspace/delete"), {
      callers: "agents",
      irreversible: true,
      ownerOnly: true,
      scope: "admin",
    });
    const bearer = spec.components.securitySchemes.apiKey?.description ?? "";
    for (const scope of SCOPES) {
      assert.ok(bearer.includes(`\`${scope}\``), scope);
    }
  });

  test("only the operations for people signed in need the cookie", () => {
    const cookieOnly = operations
      .filter(({ operation }) => operation.security?.some((scheme) => "sessionCookie" in scheme))
      .map(({ path }) => path)
      .toSorted();
    assert.deepEqual(cookieOnly, [
      "/agent/confirmTool",
      "/agent/delete",
      "/agent/get",
      "/agent/interrupt",
      "/agent/list",
      "/agent/sendMessage",
      "/agent/start",
      "/approvals/approve",
      "/approvals/reject",
      "/waitlist/approve",
      "/waitlist/list",
      "/workspace/acceptInvitation",
      "/workspace/create",
      "/workspace/declineInvitation",
      "/workspace/invitation",
      "/workspace/list",
    ]);
    const security = { agents: undefined, anyone: [], people: [{ sessionCookie: [] }] };
    for (const { operation, path } of operations) {
      assert.deepEqual(operation.security, security[operation["x-dataembed-access"].callers], path);
    }
  });
});
