import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { ProcedureContract } from "@orpc/contract";
import { walkProcedureContractsSync } from "@orpc/server";
import { contract } from "@repo/contract";
import type { Scope } from "@repo/contract/access";
import { DEFAULT_KEY_SCOPE, getAccess, isIrreversible, SCOPES } from "@repo/contract/access";
import {
  agentCatalog,
  excludedOperations,
  ownInputOf,
  procedureAt,
  toolNameOf,
} from "@repo/contract/agent-catalog";
import {
  SCREEN_SHOW_DESCRIPTION,
  SCREEN_SHOW_TOOL,
  screenShowInputSchema,
} from "@repo/contract/agent/screen-show";
import { ACCESS_MODES } from "@repo/contract/data-source/data-source-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { MEMBER_ROLES } from "@repo/contract/member/member-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/value/value-schema";
import { z } from "zod";

import { TOOL_GUIDE, toolGuide } from "../mcp/instructions.ts";
import { META_TOOLS, SEARCH_TOOL, searchTools } from "../mcp/tool-search.ts";
import { SKILLS } from "../skill/skills.ts";
import { hasOwnPresenter } from "./presenters/index.ts";
import { AGENT_TOOLS, agentToolsFor, findAgentTool, jsonSchemaOf, listedTool } from "./registry.ts";
import type { AgentTool } from "./registry.ts";

type WalkedProcedure = Parameters<Parameters<typeof walkProcedureContractsSync>[1]>[0];

const procedures: { path: string[]; procedure: WalkedProcedure }[] = [];

walkProcedureContractsSync(contract, (procedure, path) => {
  procedures.push({ path, procedure });
});

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/u;

const textTokens = (text: string) => Math.round(text.length / 3.5);

const tokensOf = (tools: readonly AgentTool[]) => textTokens(JSON.stringify(tools.map(listedTool)));

const schemaJson = (tool: AgentTool) => jsonValueSchema.parse(tool.inputJsonSchema);

const propertiesOf = (schema: JsonValue | undefined) =>
  Object.entries(
    jsonObjectSchema.safeParse(jsonObjectSchema.safeParse(schema).data?.properties).data ?? {},
  );

const fieldNames: (schema: JsonValue | undefined) => string[] = (schema: JsonValue | undefined) =>
  schema === undefined
    ? []
    : [
        ...propertiesOf(schema).flatMap(([name, inner]) => [name, ...fieldNames(inner)]),
        ...fieldNames(jsonObjectSchema.safeParse(schema).data?.items),
      ];

const unionOptionsOf = (schema: JsonValue | undefined) => {
  const object = jsonObjectSchema.safeParse(schema).data;

  return [object?.oneOf, object?.anyOf].flatMap((options) =>
    Array.isArray(options) ? options : [],
  );
};

const writeOnlyPaths: (schema: JsonValue | undefined, prefix?: string) => string[] = (
  schema: JsonValue | undefined,
  prefix = "",
) => [
  ...new Set([
    ...unionOptionsOf(schema).flatMap((option) => writeOnlyPaths(option, prefix)),
    ...propertiesOf(schema).flatMap(([name, inner]) =>
      jsonObjectSchema.safeParse(inner).data?.writeOnly === true
        ? [`${prefix}${name}`]
        : writeOnlyPaths(inner, `${prefix}${name}.`),
    ),
  ]),
];

const descriptionsOf: (schema: JsonValue) => string[] = (schema: JsonValue) => {
  if (Array.isArray(schema)) {
    return schema.flatMap(descriptionsOf);
  }

  const object = jsonObjectSchema.safeParse(schema).data;

  if (object === undefined) {
    return [];
  }

  return Object.entries(object).flatMap(([key, inner]) => {
    const description = key === "description" ? z.string().safeParse(inner).data : undefined;

    return description === undefined ? descriptionsOf(inner) : [description];
  });
};

const RETIRED_NAMESPACES = ["attributes", "runs", "workspace"];

const NAMESPACES = [
  ...new Set([
    ...procedures.map(({ path }) => toolNameOf([path[0] ?? "", "x"]).slice(0, -2)),
    ...RETIRED_NAMESPACES,
  ]),
];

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

const writesOrReachesOut = (name: string) => {
  const { kind, openWorld } = toolNamed(name).access;

  return kind === "write" || openWorld === true;
};

const limitOf = (name: string) => {
  const [, limit] =
    propertiesOf(schemaJson(toolNamed(name))).find(([field]) => field === "limit") ?? [];

  return z.object({ default: z.number(), maximum: z.number() }).parse(limit);
};

const caller = (role: MemberRole, scope: Scope) => ({
  actor: { id: "caller", name: "Caller", kind: "api_key" as const },
  agentSession: null,
  role,
  scope,
});

const COPILOT_INSTRUCTIONS = readFileSync(repoFile("apps/web/agent/instructions.md"), "utf-8");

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
      "workspaces.create",
      "workspaces.list",
      "invitations.accept",
      "invitations.decline",
      "invitations.get",
      "waitlist.approve",
      "approvals.approve",
      "approvals.reject",
      "approvals.pendingCount",
      "allowances.list",
      "allowances.revoke",
      "mcpServers.check",
      "mcpServers.create",
      "mcpServers.delete",
      "mcpServers.update",
      "threads.delete",
      "threads.events",
      "threads.get",
      "threads.interrupt",
      "threads.list",
      "threads.sendMessage",
      "threads.start",
    ]) {
      assert.ok(excluded.has(path), path);
    }

    assert.equal(excluded.size, 28);
    assert.equal(AGENT_TOOLS.length, 102);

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

    assert.equal(toolNameOf(["views", "saveForEveryone"]), "views_save_for_everyone");
    assert.equal(toolNameOf(["dataSources", "connectSample"]), "data_sources_connect_sample");
  });

  test("plugin tools point at status.reason for why a plugin isn't ready", () => {
    for (const name of ["plugins_get", "plugins_list"]) {
      const { description } = toolNamed(name);
      assert.match(description, /needs_configuration[^)]*reason says why/u, name);
      assert.doesNotMatch(description, /what it lacks/u, name);
    }
  });

  test("every own input is one z.object whose JSON Schema is an object; none names a workspace", () => {
    for (const { path, procedure } of procedures) {
      assert.ok(procedure instanceof ProcedureContract, path.join("."));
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

  test("the catalog knows every writeOnly field its JSON Schema declares", () => {
    for (const tool of AGENT_TOOLS) {
      const declared = writeOnlyPaths(schemaJson(tool));
      assert.deepEqual([...tool.writeOnly].toSorted(), declared.toSorted(), tool.name);
    }
  });

  test("scopes: each is used, and a new key's default isn't admin", () => {
    const used = new Set(AGENT_TOOLS.map((tool) => tool.access.scope));
    assert.deepEqual([...used].toSorted(), [...SCOPES].toSorted());
    assert.notEqual(DEFAULT_KEY_SCOPE, "admin");
  });

  test("an action and a connection test say they write or reach outside; reads don't", () => {
    assert.equal(writesOrReachesOut("actions_run"), true);
    assert.equal(writesOrReachesOut("data_sources_test_connection"), true);
    assert.equal(writesOrReachesOut("members_list"), false);
    assert.equal(writesOrReachesOut("records_list"), false);
  });

  test("a data source's test says it writes: it records the outcome, and differently each time", () => {
    assert.deepEqual(toolNamed("data_sources_test").annotations, {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
      title: "Test a data source",
    });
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
    assert.deepEqual(limitOf("activity_list"), { default: 20, maximum: 100 });
    assert.deepEqual(limitOf("sql_query"), { default: 50, maximum: 1000 });
    assert.deepEqual(limitOf("records_aggregate"), { default: 100, maximum: 500 });
  });

  test("every tool name the instructions, docs and argument descriptions mention exists", () => {
    const names = new Set(AGENT_TOOLS.map((tool) => tool.name));
    const docsDir = repoFile("apps/web/content/docs/");

    const texts = [
      ["TOOL_GUIDE", TOOL_GUIDE],
      ...readdirSync(docsDir)
        .filter((file) => file.endsWith(".mdx"))
        .map((file) => [file, readFileSync(new URL(file, docsDir), "utf-8")]),
      ...AGENT_TOOLS.map((tool) => [tool.name, tool.modelDescription]),
      ...AGENT_TOOLS.map((tool) => [
        `${tool.name}'s input`,
        descriptionsOf(schemaJson(tool)).join("\n"),
      ]),
      ...SKILLS.map((skill) => [skill.name, skill.body]),
    ];

    for (const [where, text] of texts) {
      for (const mentioned of mentionedTools(text ?? "")) {
        assert.ok(names.has(mentioned), `${where} mentions ${mentioned}, which isn't a tool`);
      }
    }

    assert.ok(mentionedTools(TOOL_GUIDE).includes("workspaces_describe"));
  });

  test("how to use the tools is said once, in the guide MCP and the copilot both get", () => {
    assert.deepEqual(
      mentionedTools(COPILOT_INSTRUCTIONS),
      [],
      "the copilot's own instructions name a dataembed tool: that belongs in the guide",
    );
    assert.match(COPILOT_INSTRUCTIONS, /guide/u);
  });

  test("the guide and the copilot's own instructions stay within their token budgets", () => {
    const everything = textTokens(toolGuide(caller("owner", "admin")));
    assert.ok(everything <= 2100, `an owner's guide: ${everything} tokens`);

    const longest = Math.max(
      ...MEMBER_ROLES.flatMap((role) =>
        SCOPES.map((scope) => textTokens(toolGuide(caller(role, scope)))),
      ),
    );

    assert.ok(longest <= 2450, `the longest guide: ${longest} tokens`);
    const own = textTokens(COPILOT_INSTRUCTIONS);
    assert.ok(own <= 1150, `the copilot's own instructions: ${own} tokens`);
  });

  test("what an agent must not miss arrives in the part of the guide a client shows", () => {
    for (const role of MEMBER_ROLES) {
      for (const scope of SCOPES) {
        const guide = toolGuide(caller(role, scope));
        const rulesEnd = guide.indexOf("\n", guide.indexOf("Just me or everyone:"));
        const referenceStart = guide.indexOf("Records: records_search");

        assert.ok(
          guide.startsWith("# Dataembed's tools\ndataembed is an app over Postgres"),
          "what it is, first",
        );
        const search = guide.indexOf(SEARCH_TOOL);
        const approvals = guide.indexOf("Approvals:");

        assert.ok(search > 0 && search < rulesEnd, `${role}/${scope}: how to find a tool`);
        assert.ok(approvals > 0 && approvals < rulesEnd, `${role}/${scope}: approvals`);
        assert.ok(rulesEnd <= 2000, `${role}/${scope}: the rules end at ${rulesEnd}`);
        assert.ok(
          referenceStart <= 4096,
          `${role}/${scope}: what this credential can't call ends at ${referenceStart}`,
        );
      }
    }
  });

  test("only the everyday tools are listed up front, and they stay within their budget", () => {
    const everything = agentToolsFor(caller("owner", "admin"));
    const listed = everything.filter((tool) => tool.listed);
    assert.deepEqual(listed.map((tool) => tool.name).toSorted(), [
      "activity_add_note",
      "activity_list",
      "activity_undo",
      "approvals_get",
      "records_create",
      "records_delete",
      "records_get",
      "records_list",
      "records_search",
      "records_update",
      "sql_query",
      "workspaces_describe",
    ]);
    const upFront = textTokens(JSON.stringify([...listed.map(listedTool), ...META_TOOLS]));
    assert.ok(upFront <= 5550, `listed up front: ${upFront} tokens`);

    const screenShow = {
      description: SCREEN_SHOW_DESCRIPTION,
      inputSchema: jsonSchemaOf(SCREEN_SHOW_TOOL, screenShowInputSchema),
      name: SCREEN_SHOW_TOOL,
    };

    const copilot = upFront + textTokens(JSON.stringify(screenShow));
    assert.ok(
      copilot <= 5800,
      `listed up front in a copilot thread, screen_show too: ${copilot} tokens`,
    );
    assert.deepEqual(
      agentToolsFor(caller("viewer", "read"))
        .filter((tool) => tool.listed)
        .map((tool) => tool.name)
        .toSorted(),
      [
        "activity_list",
        "approvals_get",
        "records_get",
        "records_list",
        "records_search",
        "sql_query",
        "workspaces_describe",
      ],
    );
  });

  test("a search finds a tool by its name, its words or its namespace, among those the caller reaches", () => {
    const reached = agentToolsFor(caller("member", "write"));

    const found = (query: string) =>
      z
        .object({ tools: z.array(z.object({ name: z.string() })) })
        .parse(JSON.parse(searchTools(reached, { limit: 10, query }).text))
        .tools.map((tool) => tool.name);

    assert.equal(found("views_update")[0], "views_update");
    assert.ok(found("pause an automation").includes("automations_pause"));
    assert.ok(found("plugins").includes("plugins_create"));
    assert.equal(found("save a view for everyone").includes("views_save_for_everyone"), false);
    assert.deepEqual(found("zzz"), []);
  });

  test("tool lists stay within their token budgets", () => {
    const everything = agentToolsFor(caller("owner", "admin"));
    assert.ok(tokensOf(everything) <= 42_000, `every tool: ${tokensOf(everything)} tokens`);
    const defaults = agentToolsFor(caller("owner", DEFAULT_KEY_SCOPE));
    assert.equal(defaults.length, 61);
    assert.ok(tokensOf(defaults) <= 24_000, `default key: ${tokensOf(defaults)} tokens`);

    for (const tool of everything) {
      assert.doesNotMatch(
        JSON.stringify(tool.inputJsonSchema),
        /"uiNode|"heading"/u,
        `${tool.name} carries the spec catalog`,
      );
    }
  });

  test("no irreversible tool reshapes its answer, so approvals_get answers it as the tool does", () => {
    const presented = AGENT_TOOLS.filter(
      ({ access, path }) => isIrreversible(access) && hasOwnPresenter(path),
    );

    assert.deepEqual(
      presented.map(({ name }) => name),
      [],
    );
  });

  test("a caller gets the tools its role and scope reach, and the role first", () => {
    const member = toolNames("member", "admin");
    const admin = toolNames("admin", "admin");
    const owner = toolNames("owner", "admin");
    assert.ok(member.has("records_update") && member.has("workspaces_leave"));
    assert.equal(member.has("workspaces_set_name"), false);
    assert.equal(member.has("data_sources_connect_sample"), false);
    assert.equal(admin.has("workspaces_delete"), false);
    assert.ok(admin.has("invitations_create") && admin.has("api_keys_create"));
    assert.ok(owner.has("workspaces_delete"));
    assert.equal(owner.size, AGENT_TOOLS.length);
    assert.equal(admin.size, AGENT_TOOLS.length - 1);
    assert.equal(member.size, 61);
    assert.ok(toolNames("viewer", "read").has("plugins_preview"));
    assert.ok(member.has("connected_apps_list") && member.has("connected_apps_revoke"));
    assert.deepEqual(member, toolNames("member", "write"));
    const read = toolNames("owner", "read");
    assert.ok(read.has("records_list") && !read.has("records_update"));
    assert.ok(read.has("records_aggregate") && !read.has("records_import"));
    assert.ok(member.has("records_import"));
    const viewer = toolNames("viewer", "admin");
    assert.deepEqual(viewer, toolNames("owner", "read"));
    assert.ok(viewer.has("sql_query") && viewer.has("sql_explain"));
    assert.equal(viewer.has("views_update"), false);
  });
});
