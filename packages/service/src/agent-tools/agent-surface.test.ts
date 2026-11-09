import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { contract } from "@repo/contract";
import {
  agentCatalog,
  callSubject,
  excludedOperations,
  ownInputOf,
  maskWriteOnly,
  procedureAt,
  SUBJECT_FIELDS,
  toolNameOf,
  WRITE_ONLY_MASK,
} from "@repo/contract/agent-catalog";
import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { DEFAULT_KEY_SCOPE, getAccess, isIrreversible, SCOPES } from "@repo/contract/access";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { ACCESS_MODES } from "@repo/contract/data-source/data-source-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/crm/value-schema";
import { walkProcedureContractsSync } from "@orpc/server";
import { z } from "zod";

import { MCP_INSTRUCTIONS } from "../mcp/instructions";
import { presentsApprovedResult } from "./presenters/approvals";
import { hasOwnPresenter } from "./presenters/index";
import { AGENT_TOOLS, agentToolsFor, findAgentTool, listedTool } from "./registry";
import type { AgentTool } from "./registry";

/**
 * The parity gate: every procedure of the contract is an agent tool — the same one over MCP and
 * in the copilot — or excluded with a reason (a public one, for visitors to the site, is
 * neither), and the generated surface keeps its rules (names, descriptions, inputs, secrets,
 * scopes, approvals, size).
 */

type WalkedProcedure = Parameters<Parameters<typeof walkProcedureContractsSync>[1]>[0];

const procedures: { path: string[]; procedure: WalkedProcedure }[] = [];
walkProcedureContractsSync(contract, (procedure, path) => {
  procedures.push({ path, procedure });
});

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/u;

/** chars / 3.5 of the tools/list JSON: the estimate the token budget below is set in. */
const tokensOf = (tools: readonly AgentTool[]) =>
  Math.round(JSON.stringify(tools.map(listedTool)).length / 3.5);

/** A tool's input JSON Schema as the JSON it is. */
const schemaJson = (tool: AgentTool): JsonValue => jsonValueSchema.parse(tool.inputJsonSchema);

const propertiesOf = (schema: JsonValue | undefined) =>
  Object.entries(
    jsonObjectSchema.safeParse(jsonObjectSchema.safeParse(schema).data?.properties).data ?? {},
  );

/** The field names anywhere in a JSON Schema (properties of objects, nested ones included). */
const fieldNames = (schema: JsonValue | undefined): string[] =>
  schema === undefined
    ? []
    : [
        ...propertiesOf(schema).flatMap(([name, inner]) => [name, ...fieldNames(inner)]),
        ...fieldNames(jsonObjectSchema.safeParse(schema).data?.items),
      ];

/** The options of a JSON Schema union (`oneOf`, as a discriminated union is, or `anyOf`). */
const unionOptionsOf = (schema: JsonValue | undefined): JsonValue[] => {
  const object = jsonObjectSchema.safeParse(schema).data;
  return [object?.oneOf, object?.anyOf].flatMap((options) =>
    Array.isArray(options) ? options : [],
  );
};

/** The dotted paths of a JSON Schema's `writeOnly` properties, in every option of a union. */
const writeOnlyPaths = (schema: JsonValue | undefined, prefix = ""): string[] => [
  ...new Set([
    ...unionOptionsOf(schema).flatMap((option) => writeOnlyPaths(option, prefix)),
    ...propertiesOf(schema).flatMap(([name, inner]) =>
      jsonObjectSchema.safeParse(inner).data?.writeOnly === true
        ? [`${prefix}${name}`]
        : writeOnlyPaths(inner, `${prefix}${name}.`),
    ),
  ]),
];

/**
 * Namespaces the contract no longer has: text naming one of their tools fails too, which
 * namespaces read from the live procedures alone can't catch.
 */
const RETIRED_NAMESPACES = ["agent", "ai", "runs"];
/** Every word that reads like one of our tool names (`records_list`, `workspace_describe`). */
const NAMESPACES = [
  ...new Set([
    ...procedures.map(({ path }) => toolNameOf([path[0] ?? "", "x"]).slice(0, -2)),
    ...RETIRED_NAMESPACES,
  ]),
];
/** Values that read like a tool name but aren't one: a data source's access mode. */
const NOT_TOOLS: ReadonlySet<string> = new Set(ACCESS_MODES);
const mentionedTools = (text: string) => {
  const pattern = new RegExp(`\\b(?:${NAMESPACES.join("|")})_[a-z_]+\\b`, "gu");
  return [...new Set(text.match(pattern))].filter((word) => !NOT_TOOLS.has(word));
};

const repoFile = (path: string) => new URL(`../../../../${path}`, import.meta.url);

const toolNamed = (name: string) => {
  const tool = findAgentTool(name);
  assert.ok(tool, name);
  return tool;
};

const asks = (name: string) => toolNamed(name).needsApproval;

/** The `limit` a tool's schema offers: its default and maximum. */
const limitOf = (name: string) => {
  const [, limit] =
    propertiesOf(schemaJson(toolNamed(name))).find(([field]) => field === "limit") ?? [];
  return z.object({ default: z.number(), maximum: z.number() }).parse(limit);
};

/** A key with `scope` whose creator has `role` now. */
const caller = (role: MemberRole, scope: Scope) => ({
  actor: { id: "caller", name: "Caller", type: "api_key" as const },
  role,
  scope,
});

const toolNames = (role: MemberRole, scope: Scope) =>
  new Set(agentToolsFor(caller(role, scope)).map((tool) => tool.name));

describe("the agent surface", () => {
  test("every procedure but a public one is a tool or an exclusion with a reason, never both", () => {
    const tools = new Set(agentCatalog().map((tool) => tool.path.join(".")));
    const excluded = new Set(excludedOperations().map((operation) => operation.path.join(".")));
    let open = 0;
    for (const { path, procedure } of procedures) {
      const where = path.join(".");
      const access = getAccess(procedure);
      assert.ok(access, `${where} declares no access`);
      if (access.callers === "people") {
        assert.ok(excluded.has(where), `${where} is people-only but not excluded`);
        assert.ok(access.reason.trim().length > 20, `${where} gives no reason`);
        assert.equal(tools.has(where), false, where);
      } else if (access.callers === "agents") {
        assert.ok(tools.has(where), `${where} is for agents but has no tool`);
        assert.equal(excluded.has(where), false, where);
      } else {
        assert.equal(tools.has(where) || excluded.has(where), false, `${where} is public`);
        open += 1;
      }
    }
    assert.equal(tools.size + excluded.size + open, procedures.length);
  });

  test("MCP and the copilot serve the same tools: one registry, an owner's admin scope reaches all", () => {
    assert.deepEqual(
      agentToolsFor(caller("owner", "admin")).map((tool) => tool.name),
      AGENT_TOOLS.map((tool) => tool.name),
    );
  });

  test("the excluded set covers what would let an agent widen its own access", () => {
    const excluded = new Set(excludedOperations().map((operation) => operation.path.join(".")));
    for (const path of [
      "workspace.create",
      "workspace.acceptInvitation",
      "workspace.declineInvitation",
      "workspace.list",
      "workspace.invitation",
      "waitlist.approve",
      "approvals.approve",
      "approvals.reject",
      // An agent starting or steering copilot threads would act, and spend, beyond its own session.
      "agent.confirmTool",
      "agent.delete",
      "agent.get",
      "agent.interrupt",
      "agent.list",
      "agent.sendMessage",
      "agent.start",
    ]) {
      assert.ok(excluded.has(path), path);
    }
    assert.equal(excluded.size, 16);
    assert.equal(AGENT_TOOLS.length, 75);
    for (const operation of excludedOperations()) {
      assert.equal(operation.access.callers, "people", operation.path.join("."));
    }
  });

  test("names are unique and valid; every tool has an agent description and an access line", () => {
    const names = AGENT_TOOLS.map((tool) => tool.name);
    assert.equal(new Set(names).size, names.length);
    for (const tool of AGENT_TOOLS) {
      assert.match(tool.name, TOOL_NAME);
      assert.equal(tool.name, toolNameOf(tool.path));
      assert.ok(tool.description.trim().length > 40, `${tool.name} has no agent description`);
      assert.ok(tool.summary.trim().length > 0, tool.name);
      assert.ok(tool.modelDescription.startsWith(tool.description), tool.name);
    }
    assert.equal(toolNameOf(["records", "updateMany"]), "records_update_many");
    assert.equal(toolNameOf(["dataSources", "createSample"]), "data_sources_create_sample");
  });

  test("plugin tools point at stateMessage: a failed readiness check names nothing missing", () => {
    for (const name of ["plugins_get", "plugins_list"]) {
      const { description } = toolNamed(name);
      assert.match(description, /needs_configuration[^)]*stateMessage says why/u, name);
      assert.doesNotMatch(description, /what it lacks/u, name);
    }
  });

  test("every own input is one z.object whose JSON Schema is an object; none names a workspace", () => {
    for (const { path, procedure } of procedures) {
      const input = ownInputOf(procedure);
      assert.ok(input instanceof z.ZodObject, path.join("."));
    }
    for (const tool of AGENT_TOOLS) {
      assert.equal(tool.inputJsonSchema.type, "object", tool.name);
      for (const field of fieldNames(schemaJson(tool))) {
        assert.ok(
          !/^(?:organization|workspace)(?:Id)?$/iu.test(field),
          `${tool.name} takes ${field}: the workspace comes from the credential`,
        );
      }
    }
  });

  test("secrets: the catalog knows every writeOnly field, only the admin scope takes one, and subjects never show one", () => {
    let secrets = 0;
    for (const tool of AGENT_TOOLS) {
      const declared = writeOnlyPaths(schemaJson(tool));
      assert.deepEqual([...tool.writeOnly].toSorted(), declared.toSorted(), tool.name);
      for (const path of tool.writeOnly) {
        secrets += 1;
        assert.equal(tool.access.scope, "admin", `${tool.name}: ${path}`);
        assert.equal(
          SUBJECT_FIELDS.some((field) => field === path),
          false,
          `${tool.name}: ${path} is a subject field`,
        );
      }
    }
    assert.equal(secrets, 4);
  });

  test("masking hides every secret, in values and in maps of them, and keeps a clear", () => {
    const secretsTool = toolNamed("plugins_set_secrets");
    const connect = toolNamed("data_sources_create");
    assert.deepEqual(
      maskWriteOnly(secretsTool, {
        pluginId: "web-search",
        secrets: { exa: "sk-1", parallel: null },
      }),
      { pluginId: "web-search", secrets: { exa: WRITE_ONLY_MASK, parallel: null } },
    );
    const shown = maskWriteOnly(connect, {
      connection: {
        database: "crm",
        host: "db.example.com",
        kind: "postgres",
        password: "hunter2",
        username: "crm",
      },
      name: "Prod",
    });
    assert.doesNotMatch(JSON.stringify(shown), /hunter2/u);
    assert.match(JSON.stringify(shown), /db\.example\.com/u, "only the password is masked");
    assert.doesNotMatch(callSubject(shown), /hunter2|••/u);
  });

  test("scopes: each is used, a new key's default isn't admin, a member reaches what acts on them", () => {
    const used = new Set(AGENT_TOOLS.map((tool) => tool.access.scope));
    assert.deepEqual([...used].toSorted(), [...SCOPES].toSorted());
    assert.notEqual(DEFAULT_KEY_SCOPE, "admin");
    // Each acts only on the caller's own membership or grants: the scope is the guard.
    const member = toolNames("member", "write");
    for (const name of ["workspace_leave", "connected_apps_list", "connected_apps_revoke"]) {
      assert.ok(member.has(name), name);
    }
  });

  test("the copilot asks before every write and every call that reaches outside, and only then", () => {
    for (const tool of AGENT_TOOLS) {
      const expected = tool.access.kind === "write" || tool.access.openWorld === true;
      assert.equal(tool.needsApproval, expected, tool.name);
    }
    assert.equal(asks("plugins_run_action"), true);
    assert.equal(asks("data_sources_test_connection"), true);
    assert.equal(asks("workspace_members"), false);
    assert.equal(asks("records_list"), false);
  });

  test("a data source's test says it writes: it records the outcome, and differently each time", () => {
    assert.deepEqual(toolNamed("data_sources_test").annotations, {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
      title: "Test a data source",
    });
    assert.equal(asks("data_sources_test"), true);
  });

  test("MCP annotations state every hint, from the access", () => {
    for (const tool of AGENT_TOOLS) {
      const { destructive, idempotent, kind, openWorld } = tool.access;
      assert.deepEqual(
        tool.annotations,
        {
          destructiveHint: kind === "write" && destructive === true,
          idempotentHint: kind === "read" || idempotent === true,
          openWorldHint: openWorld === true,
          readOnlyHint: kind === "read",
          title: tool.summary,
        },
        tool.name,
      );
    }
  });

  test("every tool takes its procedure's own input: the same fields with the same schemas, but an agent limit", () => {
    for (const tool of AGENT_TOOLS) {
      const procedureInput = ownInputOf(procedureAt(tool.path)).shape;
      assert.deepEqual(
        Object.keys(tool.input.shape).toSorted(),
        Object.keys(procedureInput).toSorted(),
        tool.name,
      );
      for (const [field, schema] of Object.entries(procedureInput)) {
        if (field !== "limit") {
          assert.equal(tool.input.shape[field], schema, `${tool.name}: ${field}`);
        }
      }
    }
  });

  test("agent page sizes are narrower than the API's", () => {
    assert.deepEqual(limitOf("records_list"), { default: 20, maximum: 50 });
    // The app's timeline reads 100 at once; so may an agent.
    assert.deepEqual(limitOf("activity_list"), { default: 20, maximum: 100 });
    // A query's rows are cut to fit as they're presented, so its limit is the API's own.
    assert.deepEqual(limitOf("sql_query"), { default: 50, maximum: 1000 });
    // A chart's groups, each a few numbers: the API's own.
    assert.deepEqual(limitOf("records_aggregate"), { default: 100, maximum: 500 });
  });

  test("every tool name the instructions and docs mention exists", () => {
    const names = new Set(AGENT_TOOLS.map((tool) => tool.name));
    const docsDir = repoFile("apps/web/content/docs/");
    const texts = [
      ["MCP_INSTRUCTIONS", MCP_INSTRUCTIONS],
      ...readdirSync(docsDir)
        .filter((file) => file.endsWith(".mdx"))
        .map((file) => [file, readFileSync(new URL(file, docsDir), "utf-8")]),
      ...AGENT_TOOLS.map((tool) => [tool.name, tool.modelDescription]),
    ];
    for (const [where, text] of texts) {
      for (const mentioned of mentionedTools(text ?? "")) {
        assert.ok(names.has(mentioned), `${where} mentions ${mentioned}, which isn't a tool`);
      }
    }
    assert.ok(mentionedTools(MCP_INSTRUCTIONS).includes("workspace_describe"));
  });

  test("tool lists stay within their token budgets", () => {
    // The spec catalog (about 4,000 tokens) is in no tool's input: plugins_create and
    // plugins_update take the manifest as plain JSON, and plugins_manifest_schema reads its schema.
    const everything = agentToolsFor(caller("owner", "admin"));
    assert.ok(tokensOf(everything) <= 27_000, `every tool: ${tokensOf(everything)} tokens`);
    const defaults = agentToolsFor(caller("owner", DEFAULT_KEY_SCOPE));
    assert.equal(defaults.length, 45);
    assert.ok(tokensOf(defaults) <= 16_000, `default key: ${tokensOf(defaults)} tokens`);
    for (const tool of everything) {
      assert.doesNotMatch(
        JSON.stringify(tool.inputJsonSchema),
        /"uiNode|"heading"/u,
        `${tool.name} carries the spec catalog`,
      );
    }
  });

  test("approvals_get presents what an approved call answered as the call's own tool would", () => {
    const presented = AGENT_TOOLS.filter(
      ({ access, path }) => isIrreversible(access) && hasOwnPresenter(path),
    );
    for (const { name, path } of presented) {
      assert.ok(
        presentsApprovedResult(path.join(".")),
        `${name} presents its result, but an approval of it answers it raw`,
      );
    }
  });

  test("a caller gets the tools its role and scope reach, and the role first", () => {
    const member = toolNames("member", "admin");
    const admin = toolNames("admin", "admin");
    const owner = toolNames("owner", "admin");
    assert.ok(member.has("records_update") && member.has("workspace_leave"));
    assert.equal(member.has("workspace_rename"), false);
    assert.equal(member.has("data_sources_create_sample"), false);
    assert.equal(admin.has("workspace_delete"), false);
    assert.ok(admin.has("workspace_invite") && admin.has("api_keys_create"));
    assert.ok(owner.has("workspace_delete"));
    assert.equal(owner.size, AGENT_TOOLS.length);
    assert.equal(admin.size, AGENT_TOOLS.length - 1);
    assert.equal(member.size, 45);
    assert.ok(member.has("connected_apps_list") && member.has("connected_apps_revoke"));
    // A member's key holding admin lists no more than their ceiling, write, reaches.
    assert.deepEqual(member, toolNames("member", "write"));
    const read = toolNames("owner", "read");
    assert.ok(read.has("records_list") && !read.has("records_update"));
    assert.ok(read.has("records_aggregate") && !read.has("records_import"));
    assert.ok(member.has("records_import"));
  });
});
