// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { accessAt, contract } from "@repo/contract";
import { excludedOperations, toolNameOf } from "@repo/contract/agent-catalog";
import type { Access, Scope } from "@repo/contract/access";
import {
  DEFAULT_KEY_SCOPES,
  getAccess,
  roleReaches,
  SCOPE_IDS,
  scopeInfo,
} from "@repo/contract/access";
import type { Actor } from "@repo/contract/crm/value-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";
import {
  call,
  getRouter,
  ORPCError,
  os,
  Procedure,
  walkProcedureContractsSync,
} from "@orpc/server";

import { findAgentTool } from "../agent-tools/registry";
import { requireSession, requireWorkspace } from "../orpc";
import type { ORPCContext, RequestPrincipal } from "../orpc-context";
import { appRouter } from "../root-router";
import { dbSuiteSkip } from "../testing/db-suite";
import { createRecord } from "../testing/records";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addMember,
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
  setMemberRole,
} from "../testing/workspace-fixture";
import { NOT_A_MEMBER_MESSAGE } from "./resolve-workspace";
import { assertScope, createWorkspaceContext } from "./workspace-context";

/**
 * The one middleware against each procedure's declared access: every kind of principal (people
 * signed in, the copilot, API keys and connected apps, by the role of the person they act for and
 * the scopes they hold) crossed
 * with one procedure of every policy class (each scope with its role, any-scope, excluded). A
 * refused call is FORBIDDEN with the message for that principal, before its input is validated;
 * an allowed one reaches validation (the inputs here are invalid on purpose, so nothing runs;
 * where a procedure takes none, the person is put back as it was).
 */
type Client = ReturnType<typeof routerClientFor>;

/** One procedure per policy class, called with an input it refuses (or none it needs). */
const CASES: { call: (client: Client) => Promise<object>; path: [string, string] }[] = [
  { call: (client) => client.records.get({ object: "", recordId: "" }), path: ["records", "get"] },
  {
    call: (client) => client.records.delete({ object: "", recordIds: [] }),
    path: ["records", "delete"],
  },
  { call: (client) => client.objects.get({ object: "" }), path: ["objects", "get"] },
  {
    call: (client) => client.objects.create({ labelPlural: "", labelSingular: "" }),
    path: ["objects", "create"],
  },
  {
    call: (client) => client.objects.delete({ object: "" }),
    path: ["objects", "delete"],
  },
  {
    call: (client) => client.plugins.runAction({ actionId: "", pluginId: "" }),
    path: ["plugins", "runAction"],
  },
  { call: (client) => client.dataSources.sync({ dataSource: "" }), path: ["dataSources", "sync"] },
  // Its input is valid: an allowed caller gets the list.
  { call: (client) => client.workspace.invitations({}), path: ["workspace", "invitations"] },
  {
    call: (client) =>
      client.dataSources.updateConnection({
        connection: {
          database: "",
          host: "",
          kind: "postgres",
          password: "",
          port: 0,
          sslMode: "verify-full",
          username: "",
        },
        dataSource: "",
      }),
    path: ["dataSources", "updateConnection"],
  },
  { call: (client) => client.plugins.get({ pluginId: "" }), path: ["plugins", "get"] },
  {
    call: (client) => client.agent.renameThread({ threadId: "", title: "" }),
    path: ["agent", "renameThread"],
  },
  { call: (client) => client.workspace.invitation({ id: "" }), path: ["workspace", "invitation"] },
  {
    call: (client) => client.workspace.delete({ confirmName: "" }),
    path: ["workspace", "delete"],
  },
  // Its input is valid: an allowed caller leaves (the only owner is refused), and rejoins after.
  { call: (client) => client.workspace.leave({}), path: ["workspace", "leave"] },
  {
    call: (client) => client.connectedApps.revoke({ app: "" }),
    path: ["connectedApps", "revoke"],
  },
];

/** What decides a procedure's answer to a principal: its callers, role, scope and workspace. */
const policyClass = (access: Access) =>
  [
    access.callers,
    access.role,
    access.scope ?? "any",
    access.callers === "people" && access.workspace === false ? "no workspace" : "workspace",
  ].join(" / ");

const declared = (path: readonly string[]) => {
  const access = accessAt(path);
  assert.ok(access, `${path.join(".")} declares no access`);
  return access;
};

interface Principal {
  /** What a credential is called in a refusal: an API key, or a connected app's connection. */
  credential: "connection" | "key" | null;
  /** For credentials: what they hold. People signed in and the copilot hold every scope. */
  keyScopes: readonly Scope[] | null;
  label: string;
  /** Someone signed in, rather than an agent (a key, the copilot) acting for them. */
  person: boolean;
  principal: RequestPrincipal;
  role: MemberRole;
}

/** The FORBIDDEN message `principal` gets from a procedure with `access`, or null when allowed. */
const refusal = (principal: Principal, access: Access): string | null => {
  if (access.callers === "people" && !principal.person) {
    return access.reason;
  }
  if (!roleReaches(principal.role, access.role)) {
    return access.role === "owner"
      ? "Only a workspace owner can do this."
      : "Only workspace owners and admins can do this. Ask an owner or admin.";
  }
  if (
    access.scope !== null &&
    principal.keyScopes !== null &&
    !principal.keyScopes.includes(access.scope)
  ) {
    const { grantRole, label } = scopeInfo(access.scope);
    const ownerOnly = grantRole === "owner";
    if (principal.credential === "connection") {
      // A connection's person allows a scope only as far as their role may grant it.
      const hint = roleReaches(principal.role, grantRole)
        ? "Reconnect the app and allow it."
        : `Only ${ownerOnly ? "an owner" : "an owner or admin"} can allow it, on an app they connect themselves, so this connection can't get it.`;
      return `This connection doesn't have ${label} (${access.scope}). ${hint}`;
    }
    const hint = ownerOnly
      ? "Only an owner can create a key with it."
      : "An owner or admin can create a key with it.";
    return `This key doesn't have ${label} (${access.scope}). ${hint}`;
  }
  return null;
};

/** How a call ended: "ok", or its error's code and message. */
const outcome = async (pending: Promise<object>) => {
  try {
    await pending;
    return { code: "ok", message: "" };
  } catch (error) {
    if (error instanceof ORPCError) {
      return { code: error.code, message: error.message };
    }
    throw error;
  }
};

describe("access middleware", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  const people: Record<MemberRole, string> = { admin: "", member: "", owner: "" };
  const extraUsers: string[] = [];
  const extraWorkspaces: string[] = [];

  /** Adds a person to the fixture's workspace with `role`; returns their user id. */
  const join = async (role: MemberRole) => {
    const userId = await addMember(fixture.organizationId, role);
    extraUsers.push(userId);
    return userId;
  };

  /** Puts `userId` back in the fixture's workspace with `role` if a case took them out. */
  const keepMember = async (userId: string, role: MemberRole) => {
    const membership = await db.query.member.findFirst({
      where: { organizationId: fixture.organizationId, userId },
    });
    if (!membership) {
      await db.insert(member).values({
        createdAt: new Date(),
        id: randomUUID(),
        organizationId: fixture.organizationId,
        role,
        userId,
      });
    }
  };

  const keyOf = (role: MemberRole, scopes: readonly Scope[]): Principal => ({
    credential: "key",
    keyScopes: scopes,
    label: `${role}'s key with ${scopes.join(", ") || "no scope"}`,
    person: false,
    principal: {
      key: {
        creatorId: people[role],
        creatorRole: role,
        expiresAt: null,
        id: randomUUID(),
        name: "Script",
        organizationId: fixture.organizationId,
        scopes: [...scopes],
      },
      kind: "api_key",
    },
    role,
  });

  /** An app connected over OAuth for the person with `role`, holding `scopes` now. */
  const connectionOf = (role: MemberRole, scopes: readonly Scope[]): Principal => ({
    credential: "connection",
    keyScopes: scopes,
    label: `${role}'s connected app with ${scopes.join(", ") || "no scope"}`,
    person: false,
    principal: {
      grant: {
        consentId: randomUUID(),
        name: "Claude via Someone",
        organizationId: fixture.organizationId,
        role,
        scopes: [...scopes],
        userId: people[role],
      },
      kind: "oauth",
    },
    role,
  });

  const signedIn = (role: MemberRole): Principal => ({
    credential: null,
    keyScopes: null,
    label: `${role} signed in`,
    person: true,
    principal: {
      kind: "session",
      session: fakeSession({ userId: people[role] }),
    },
    role,
  });

  const copilotOf = (role: MemberRole): Principal => ({
    credential: null,
    keyScopes: null,
    label: `${role}'s copilot`,
    person: false,
    principal: { kind: "copilot", organizationId: fixture.organizationId, userId: people[role] },
    role,
  });

  /**
   * The router as a request from a page of the fixture's workspace (`WORKSPACE_HEADER`): what a
   * signed-in person's calls name; keys, apps and the copilot ignore it.
   */
  const inWorkspace = (principal: RequestPrincipal) =>
    routerClientFor(principal, new Headers({ [WORKSPACE_HEADER]: fixture.slug }));

  /** The admin's copilot syncing a data source: a tool call, so a request with its own principal. */
  const adminsCopilotSync = () =>
    routerClientFor(copilotOf("admin").principal).dataSources.sync({ dataSource: "" });

  before(async () => {
    fixture = await createTestWorkspace("Owner");
    await bootstrapTestWorkspace(fixture.organizationId);
    people.owner = fixture.userId;
    people.admin = await join("admin");
    people.member = await join("member");
  });

  after(async () => {
    if (extraWorkspaces.length > 0) {
      await db.delete(organization).where(inArray(organization.id, extraWorkspaces));
    }
    for (const userId of extraUsers) {
      await db.delete(user).where(eq(user.id, userId));
    }
    await fixture.remove();
    await closeTestPools();
  });

  test("the cases cover every policy class the contract declares", () => {
    const classes = new Set<string>();
    walkProcedureContractsSync(contract, (procedure) => {
      const access = getAccess(procedure);
      assert.ok(access);
      classes.add(policyClass(access));
    });
    assert.deepEqual(
      new Set(CASES.map((testCase) => policyClass(declared(testCase.path)))),
      classes,
    );
  });

  test("each principal is allowed or refused, by callers, then role, then scope", async () => {
    const roles: MemberRole[] = ["member", "admin", "owner"];
    const principals = roles.flatMap((role) => [
      signedIn(role),
      copilotOf(role),
      keyOf(role, DEFAULT_KEY_SCOPES),
      keyOf(role, ["records:read"]),
      keyOf(
        role,
        SCOPE_IDS.filter((scope) => roleReaches(role, scopeInfo(scope).grantRole)),
      ),
      keyOf(role, ["settings:manage", "team:manage", "credentials:manage"]),
      connectionOf(role, ["records:read", "records:write", "schema:read", "plugins:run"]),
      connectionOf(
        role,
        SCOPE_IDS.filter((scope) => roleReaches(role, scopeInfo(scope).grantRole)),
      ),
    ]);
    for (const principal of principals) {
      const client = inWorkspace(principal.principal);
      for (const testCase of CASES) {
        const where = `${principal.label} → ${testCase.path.join(".")}`;
        const expected = refusal(principal, declared(testCase.path));
        const result = await outcome(testCase.call(client));
        await keepMember(people[principal.role], principal.role);
        if (expected === null) {
          assert.ok(["ok", "BAD_REQUEST"].includes(result.code), `${where}: ${result.message}`);
        } else {
          assert.deepEqual(result, { code: "FORBIDDEN", message: expected }, where);
        }
      }
    }
  });

  test("a signed-in person acts only in a workspace they belong to; nothing is made for them", async () => {
    const userId = randomUUID();
    await db.insert(user).values({ email: `${userId}@example.com`, id: userId, name: "Nomad" });
    extraUsers.push(userId);
    const nomad: RequestPrincipal = {
      kind: "session",
      session: fakeSession({ name: "Nomad", userId }),
    };
    const { workspaces } = await inWorkspace(nomad).workspace.list({});
    assert.deepEqual(workspaces, []);
    assert.deepEqual(await outcome(inWorkspace(nomad).workspace.get({})), {
      code: "FORBIDDEN",
      message: NOT_A_MEMBER_MESSAGE,
    });
    // A call naming no workspace is refused before anything else: the page always names one.
    const nowhere = await outcome(routerClientFor(nomad).workspace.get({}));
    assert.equal(nowhere.code, "BAD_REQUEST");
    assert.deepEqual(await db.select().from(member).where(eq(member.userId, userId)), []);
  });

  test("keys, connected apps and the copilot act in their own workspace, whatever a request names", async () => {
    const other = await createTestWorkspace("Elsewhere");
    extraWorkspaces.push(other.organizationId);
    extraUsers.push(other.userId);
    for (const principal of [keyOf("owner", []), connectionOf("owner", []), copilotOf("owner")]) {
      for (const named of [other.slug, "nowhere-abcdef"]) {
        const client = routerClientFor(
          principal.principal,
          new Headers({ [WORKSPACE_HEADER]: named }),
        );
        const { workspace } = await client.workspace.get({});
        assert.equal(workspace.id, fixture.organizationId, `${principal.label} naming ${named}`);
      }
    }
  });

  test("role goes before scope: a member's key holding an admin scope hears to ask an admin", async () => {
    const client = routerClientFor(keyOf("member", ["team:manage"]).principal);
    await assert.rejects(client.workspace.invitations({}), {
      code: "FORBIDDEN",
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    });
  });

  test("a procedure that declares no access is refused to everyone", async () => {
    const context: ORPCContext = {
      headers: new Headers(),
      principal: signedIn("owner").principal,
    };
    const base = os.$context<ORPCContext>();
    for (const undeclared of [
      base.use(requireWorkspace).handler(() => "reached"),
      base.use(requireSession).handler(() => "reached"),
    ]) {
      await assert.rejects(call(undeclared, undefined, { context }), {
        code: "INTERNAL_SERVER_ERROR",
        message: "This operation declares no access, so nobody may call it.",
      });
    }
  });

  test("a request resolves its workspace once, however many procedures it calls", async () => {
    const request = inWorkspace(signedIn("member").principal);
    const refused = {
      code: "FORBIDDEN",
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    };
    assert.deepEqual(await outcome(request.workspace.invitations({})), refused);
    await setMemberRole(fixture.organizationId, people.member, "admin");
    try {
      // The same request (its context, its principal) keeps the workspace it resolved first.
      assert.deepEqual(await outcome(request.workspace.invitations({})), refused);
      const next = inWorkspace(signedIn("member").principal);
      const promoted = await outcome(next.workspace.invitations({}));
      assert.equal(promoted.code, "ok");
    } finally {
      await setMemberRole(fixture.organizationId, people.member, "member");
    }
  });

  test("the copilot acts with its person's role now, and not at all once they're gone", async () => {
    const asAdmin = await outcome(adminsCopilotSync());
    assert.equal(asAdmin.code, "BAD_REQUEST");
    await setMemberRole(fixture.organizationId, people.admin, "member");
    assert.deepEqual(await outcome(adminsCopilotSync()), {
      code: "FORBIDDEN",
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    });
    await setMemberRole(fixture.organizationId, people.admin, "admin");
    const outsider = routerClientFor({
      kind: "copilot",
      organizationId: fixture.organizationId,
      userId: randomUUID(),
    });
    assert.deepEqual(await outcome(outsider.records.list({ object: "companies" })), {
      code: "FORBIDDEN",
      message: "You no longer have access to this workspace.",
    });
  });

  test("an excluded operation refuses every agent with its reason, before reading input", async () => {
    const agents = [copilotOf("owner"), keyOf("owner", SCOPE_IDS)];
    const excluded = excludedOperations();
    assert.ok(excluded.length > 0);
    for (const operation of excluded) {
      const where = operation.path.join(".");
      assert.equal(findAgentTool(toolNameOf(operation.path)), undefined, where);
      const procedure = getRouter(appRouter, operation.path);
      assert.ok(procedure instanceof Procedure, where);
      for (const agent of agents) {
        const context: ORPCContext = { headers: new Headers(), principal: agent.principal };
        await assert.rejects(
          call(procedure, { malformed: true }, { context }),
          { code: "FORBIDDEN", message: operation.access.reason },
          `${agent.label} → ${where}`,
        );
      }
    }
  });

  test("the workspace's activity needs records:read; its summary any scope", async () => {
    await createRecord(fixture.workspace, { object: "companies", values: { name: "Busy Co" } });
    const without = routerClientFor(keyOf("owner", ["schema:read"]).principal);
    await assert.rejects(without.records.activity({}), { code: "FORBIDDEN" });
    const summary = await without.workspace.get({});
    assert.equal(summary.workspace.role, "owner");
    const reader = routerClientFor(keyOf("owner", ["records:read"]).principal);
    const { activity } = await reader.records.activity({});
    assert.ok(activity.length > 0);
  });
});

/** A member's call, by `actor`, holding `plugins:run` only. */
const lacking = (actor: Actor) =>
  createWorkspaceContext({
    actor,
    organizationId: randomUUID(),
    role: "member",
    scopes: ["plugins:run"],
    userId: randomUUID(),
  });

describe("callers without a credential, and the services' own scope checks", () => {
  test("an anonymous caller is told to sign in, before its input is validated", async () => {
    const anonymous = routerClientFor({ kind: "anonymous" });
    await assert.rejects(anonymous.records.list({ limit: 0, object: "" }), {
      code: "UNAUTHORIZED",
      message: "You must be logged in to access this resource",
    });
    await assert.rejects(anonymous.workspace.list({}), {
      code: "UNAUTHORIZED",
      message: "You must be logged in to access this resource",
    });
  });

  test("a refused credential hears why, whatever the procedure", async () => {
    const revoked = routerClientFor({
      kind: "rejected",
      message: "This API key has been revoked.",
    });
    for (const pending of [
      revoked.records.list({ object: "people" }),
      revoked.workspace.list({}),
    ]) {
      await assert.rejects(pending, {
        code: "UNAUTHORIZED",
        message: "This API key has been revoked.",
      });
    }
  });

  test("a service's own scope check words the refusal for the credential the call acts with", () => {
    const cases: [Actor, string][] = [
      [
        { id: randomUUID(), name: "Script", type: "api_key" },
        "This key doesn't have Read records (records:read). An owner or admin can create a key with it.",
      ],
      [
        { id: randomUUID(), name: "Claude via Max", type: "oauth" },
        "This connection doesn't have Read records (records:read). Reconnect the app and allow it.",
      ],
      [
        { id: "enrich", name: "Enrich", type: "plugin" },
        "This plugin acts with the scopes of the key or connected app that started it, which doesn't have Read records (records:read).",
      ],
    ];
    for (const [actor, message] of cases) {
      assert.throws(() => assertScope(lacking(actor), "records:read"), {
        code: "FORBIDDEN",
        message,
      });
    }
  });
});
