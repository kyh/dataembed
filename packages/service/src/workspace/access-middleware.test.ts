// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { accessAt, contract } from "@repo/contract";
import { excludedOperations, procedureAt, toolNameOf } from "@repo/contract/agent-catalog";
import type { Access, Scope } from "@repo/contract/access";
import {
  access as declareAccess,
  DEFAULT_KEY_SCOPE,
  getAccess,
  isIrreversible,
  roleCeiling,
  scopeInfo,
  scopeReaches,
} from "@repo/contract/access";
import { PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import type { Actor } from "@repo/contract/crm/value-schema";
import { actsInWorkspace } from "@repo/contract/base";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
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
import { allowAnyone, requireSession, requireWorkspace } from "../orpc";
import type { ORPCContext, RequestPrincipal } from "../orpc-context";
import { appRouter } from "../root-router";
import { createAgentSession } from "../testing/agent-sessions";
import { dbSuiteSkip } from "../testing/db-suite";
import { createRecord } from "../testing/records";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addMember,
  connectSalesSample,
  closeTestPools,
  createTestWorkspace,
  setMemberRole,
} from "../testing/workspace-fixture";
import { NOT_A_MEMBER_MESSAGE } from "./resolve-workspace";
import { createWorkspaceContext, scopeRefusal } from "./workspace-context";

/**
 * The one middleware against each procedure's declared access: every kind of principal (people
 * signed in, the copilot, API keys and connected apps, by the role of the person they act for and
 * the scope they hold) crossed with one procedure of every policy class (each scope, owner-only,
 * excluded). A
 * refused call is FORBIDDEN with the message for that principal, before its input is validated;
 * an allowed one reaches validation (the inputs here are invalid on purpose, so nothing runs;
 * where a procedure takes none, the person is put back as it was, and an agent's irreversible call
 * waits for approval instead).
 */
type Client = ReturnType<typeof routerClientFor>;

/**
 * One procedure per policy class, called in the workspace `workspace` with an input it refuses (or
 * none it needs).
 */
const CASES: {
  call: (client: Client, workspace: string) => Promise<object>;
  path: [string, string];
}[] = [
  {
    call: (client, workspace) => client.records.get({ object: "", recordId: "", workspace }),
    path: ["records", "get"],
  },
  {
    call: (client, workspace) => client.records.delete({ object: "", recordIds: [], workspace }),
    path: ["records", "delete"],
  },
  {
    call: (client, workspace) => client.objects.get({ object: "", workspace }),
    path: ["objects", "get"],
  },
  {
    call: (client, workspace) =>
      client.plugins.runAction({ actionId: "", pluginId: "", workspace }),
    path: ["plugins", "runAction"],
  },
  {
    call: (client, workspace) => client.dataSources.sync({ dataSource: "", workspace }),
    path: ["dataSources", "sync"],
  },
  // Its input is valid: an allowed caller gets the list.
  {
    call: (client, workspace) => client.workspace.invitations({ workspace }),
    path: ["workspace", "invitations"],
  },
  {
    call: (client, workspace) =>
      client.dataSources.updateConnection({
        connection: {
          database: "",
          host: "",
          password: "",
          port: 0,
          sslMode: "verify-full",
          username: "",
        },
        dataSource: "",
        workspace,
      }),
    path: ["dataSources", "updateConnection"],
  },
  {
    call: (client, workspace) => client.plugins.get({ pluginId: "", workspace }),
    path: ["plugins", "get"],
  },
  { call: (client) => client.workspace.invitation({ id: "" }), path: ["workspace", "invitation"] },
  { call: (client) => client.waitlist.join({ email: "" }), path: ["waitlist", "join"] },
  {
    call: (client, workspace) => client.workspace.delete({ confirmName: "", workspace }),
    path: ["workspace", "delete"],
  },
  // Its input is valid: an allowed caller leaves (the only owner is refused), and rejoins after.
  {
    call: (client, workspace) => client.workspace.leave({ workspace }),
    path: ["workspace", "leave"],
  },
  {
    call: (client, workspace) => client.connectedApps.revoke({ app: "", workspace }),
    path: ["connectedApps", "revoke"],
  },
  {
    call: (client, workspace) => client.approvals.approve({ approval: "", workspace }),
    path: ["approvals", "approve"],
  },
];

const declared = (path: readonly string[]) => {
  const access = accessAt(path);
  assert.ok(access, `${path.join(".")} declares no access`);
  return access;
};

/** What decides a procedure's answer to a principal: its callers, scope, owners and workspace. */
const policyClass = (path: readonly string[]) => {
  const [namespace = "", name = ""] = path;
  const access = declared(path);
  if (access.callers === "anyone") {
    return "anyone";
  }
  return access.callers === "people"
    ? [
        "people",
        actsInWorkspace(procedureAt([namespace, name])) ? "workspace" : "no workspace",
      ].join(" / ")
    : ["agents", access.scope, access.ownerOnly === true ? "owners" : "anyone"].join(" / ");
};

interface Principal {
  /** What a credential is called in a refusal: an API key, or a connected app's connection. */
  credential: "connection" | "key" | null;
  /** For credentials: what they hold. People signed in and the copilot hold their role's ceiling. */
  keyScope: Scope | null;
  label: string;
  /** Someone signed in, rather than an agent (a key, the copilot) acting for them. */
  person: boolean;
  principal: RequestPrincipal;
  role: MemberRole;
}

/** The FORBIDDEN message `principal` gets from a procedure with `access`, or null when allowed. */
const refusal = (principal: Principal, access: Access): string | null => {
  if (access.callers === "anyone") {
    return null;
  }
  if (access.callers === "people") {
    return principal.person ? null : access.reason;
  }
  if (access.ownerOnly === true && principal.role !== "owner") {
    return "Only a workspace owner can do this.";
  }
  if (!scopeReaches(roleCeiling(principal.role), access.scope)) {
    return "Only workspace owners and admins can do this. Ask an owner or admin.";
  }
  if (principal.keyScope !== null && !scopeReaches(principal.keyScope, access.scope)) {
    const hint =
      principal.credential === "connection"
        ? "Reconnect the app and allow it."
        : "Create a key with it.";
    return `This ${principal.credential ?? "call"} doesn't have the ${scopeInfo(access.scope).label} scope (${access.scope}). ${hint}`;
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
  /** Each person's copilot session. */
  const sessions: Record<MemberRole, string> = { admin: "", member: "", owner: "" };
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

  const keyOf = (role: MemberRole, scope: Scope): Principal => ({
    credential: "key",
    keyScope: scope,
    label: `${role}'s key with ${scope}`,
    person: false,
    principal: {
      key: {
        creatorId: people[role],
        creatorRole: role,
        expiresAt: null,
        id: randomUUID(),
        name: "Script",
        organizationId: fixture.organizationId,
        scope,
      },
      kind: "api_key",
    },
    role,
  });

  /** An app connected over OAuth for the person with `role`, holding `scope` now. */
  const connectionOf = (role: MemberRole, scope: Scope): Principal => ({
    credential: "connection",
    keyScope: scope,
    label: `${role}'s connected app with ${scope}`,
    person: false,
    principal: {
      grant: {
        consentId: randomUUID(),
        name: "Claude via Someone",
        organizationId: fixture.organizationId,
        role,
        scope,
        userId: people[role],
      },
      kind: "oauth",
    },
    role,
  });

  const signedIn = (role: MemberRole): Principal => ({
    credential: null,
    keyScope: null,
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
    keyScope: null,
    label: `${role}'s copilot`,
    person: false,
    principal: {
      agentSessionId: sessions[role],
      kind: "copilot",
      organizationId: fixture.organizationId,
      role,
      sessionKind: "thread",
      userId: people[role],
    },
    role,
  });

  /**
   * The admin's copilot syncing a data source, its request checked with `role`: a tool call, so a
   * request with its own principal.
   */
  const adminsCopilotSync = (role: MemberRole) =>
    routerClientFor({
      agentSessionId: sessions.admin,
      kind: "copilot",
      organizationId: fixture.organizationId,
      role,
      sessionKind: "thread",
      userId: people.admin,
    }).dataSources.sync({ dataSource: "", workspace: fixture.slug });

  before(async () => {
    fixture = await createTestWorkspace("Owner");
    await connectSalesSample(fixture.organizationId);
    people.owner = fixture.userId;
    people.admin = await join("admin");
    people.member = await join("member");
    const roles: readonly MemberRole[] = ["admin", "member", "owner"];
    for (const role of roles) {
      sessions[role] = await createAgentSession(fixture.organizationId, people[role]);
    }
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
    walkProcedureContractsSync(contract, (procedure, path) => {
      assert.ok(getAccess(procedure));
      classes.add(policyClass(path));
    });
    assert.deepEqual(new Set(CASES.map((testCase) => policyClass(testCase.path))), classes);
  });

  test("each principal is allowed or refused, by callers, then role, then scope", async () => {
    const roles: MemberRole[] = ["member", "admin", "owner"];
    const principals = roles.flatMap((role) => [
      signedIn(role),
      copilotOf(role),
      keyOf(role, "read"),
      keyOf(role, DEFAULT_KEY_SCOPE),
      keyOf(role, "admin"),
      connectionOf(role, "read"),
      connectionOf(role, roleCeiling(role)),
      connectionOf(role, "admin"),
    ]);
    for (const principal of principals) {
      const client = routerClientFor(principal.principal);
      for (const testCase of CASES) {
        const where = `${principal.label} → ${testCase.path.join(".")}`;
        const access = declared(testCase.path);
        const expected = refusal(principal, access);
        const result = await outcome(testCase.call(client, fixture.slug));
        await keepMember(people[principal.role], principal.role);
        if (expected === null) {
          const runs = principal.person || !isIrreversible(access) ? "ok" : PENDING_APPROVAL;
          assert.ok([runs, "BAD_REQUEST"].includes(result.code), `${where}: ${result.message}`);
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
    const client = routerClientFor(nomad);
    const { workspaces } = await client.workspace.list({});
    assert.deepEqual(workspaces, []);
    assert.deepEqual(await outcome(client.workspace.get({ workspace: fixture.slug })), {
      code: "FORBIDDEN",
      message: NOT_A_MEMBER_MESSAGE,
    });
    // A call naming no workspace is refused before anything else: the page always names one.
    const get = getRouter(appRouter, ["workspace", "get"]);
    assert.ok(get instanceof Procedure);
    const context: ORPCContext = { headers: new Headers(), principal: nomad };
    await assert.rejects(call(get, {}, { context }), {
      code: "BAD_REQUEST",
      message: "Name the workspace this call is for: its slug, as the input's workspace.",
    });
    assert.deepEqual(await db.select().from(member).where(eq(member.userId, userId)), []);
  });

  test("keys, connected apps and the copilot act only in their own workspace", async () => {
    const other = await createTestWorkspace("Elsewhere");
    extraWorkspaces.push(other.organizationId);
    extraUsers.push(other.userId);
    for (const principal of [
      keyOf("owner", "read"),
      connectionOf("owner", "read"),
      copilotOf("owner"),
    ]) {
      const client = routerClientFor(principal.principal);
      const { workspace } = await client.workspace.get({ workspace: fixture.slug });
      assert.equal(workspace.id, fixture.organizationId, principal.label);
      for (const named of [other.slug, "nowhere-abcdef"]) {
        assert.deepEqual(
          await outcome(client.workspace.get({ workspace: named })),
          {
            code: "FORBIDDEN",
            message: `This credential acts only in its own workspace: name it as "workspace": "${fixture.slug}".`,
          },
          `${principal.label} naming ${named}`,
        );
      }
    }
  });

  test("role goes before scope: a member's key holding admin hears to ask an admin", async () => {
    const client = routerClientFor(keyOf("member", "admin").principal);
    await assert.rejects(client.workspace.invitations({ workspace: fixture.slug }), {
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
      base.use(allowAnyone).handler(() => "reached"),
    ]) {
      await assert.rejects(call(undeclared, undefined, { context }), {
        code: "INTERNAL_SERVER_ERROR",
        message: "This operation declares no access, so nobody may call it.",
      });
    }
  });

  test("a request resolves each workspace it names once, however many procedures it calls", async () => {
    const request = routerClientFor(signedIn("member").principal);
    const workspace = fixture.slug;
    const refused = {
      code: "FORBIDDEN",
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    };
    assert.deepEqual(await outcome(request.workspace.invitations({ workspace })), refused);
    await setMemberRole(fixture.organizationId, people.member, "admin");
    try {
      // The same request (its context, its principal) keeps the workspace it resolved first.
      assert.deepEqual(await outcome(request.workspace.invitations({ workspace })), refused);
      // Another workspace it names is resolved for itself.
      const other = await createTestWorkspace("Other");
      extraWorkspaces.push(other.organizationId);
      extraUsers.push(other.userId);
      assert.deepEqual(await outcome(request.workspace.get({ workspace: other.slug })), {
        code: "FORBIDDEN",
        message: NOT_A_MEMBER_MESSAGE,
      });
      const next = routerClientFor(signedIn("member").principal);
      const promoted = await outcome(next.workspace.invitations({ workspace }));
      assert.equal(promoted.code, "ok");
    } finally {
      await setMemberRole(fixture.organizationId, people.member, "member");
    }
  });

  // Its token checks the person's role now on every request (`mcp/server.test.ts`).
  test("the copilot acts with the role its session's request was checked with", async () => {
    const asAdmin = await outcome(adminsCopilotSync("admin"));
    assert.equal(asAdmin.code, "BAD_REQUEST");
    assert.deepEqual(await outcome(adminsCopilotSync("member")), {
      code: "FORBIDDEN",
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    });
  });

  test("an excluded operation refuses every agent with its reason, before reading input", async () => {
    const agents = [copilotOf("owner"), keyOf("owner", "admin"), connectionOf("owner", "admin")];
    // Whatever workspace the call names, or none: it isn't resolved for them at all.
    const inputs = [
      { malformed: true, workspace: fixture.slug },
      { malformed: true },
      { workspace: "nowhere-abcdef" },
    ];
    const excluded = excludedOperations();
    assert.ok(excluded.length > 0);
    for (const operation of excluded) {
      const where = operation.path.join(".");
      assert.equal(findAgentTool(toolNameOf(operation.path)), undefined, where);
      const procedure = getRouter(appRouter, operation.path);
      assert.ok(procedure instanceof Procedure, where);
      for (const agent of agents) {
        const context: ORPCContext = { headers: new Headers(), principal: agent.principal };
        for (const input of inputs) {
          await assert.rejects(
            call(procedure, input, { context }),
            { code: "FORBIDDEN", message: operation.access.reason },
            `${agent.label} → ${where} with ${JSON.stringify(input)}`,
          );
        }
      }
    }
  });

  test("a read key reads the workspace's activity and its summary", async () => {
    await createRecord(fixture.workspace, { object: "companies", values: { name: "Busy Co" } });
    const reader = routerClientFor(keyOf("owner", "read").principal);
    const summary = await reader.workspace.get({ workspace: fixture.slug });
    assert.equal(summary.workspace.role, "owner");
    const { entries } = await reader.activity.list({ workspace: fixture.slug });
    assert.ok(entries.length > 0);
  });
});

/** A member's call, by `actor`, holding read only. */
const lacking = (actor: Actor) =>
  createWorkspaceContext({
    actor,
    organizationId: randomUUID(),
    role: "member",
    scope: "read",
    userId: randomUUID(),
  });

describe("callers without a credential, and scope refusals", () => {
  test("an anonymous caller is told to sign in, before its input is validated", async () => {
    const anonymous = routerClientFor({ kind: "anonymous" });
    await assert.rejects(anonymous.records.list({ limit: 0, object: "", workspace: "" }), {
      code: "UNAUTHORIZED",
      message: "You must be logged in to access this resource",
    });
    await assert.rejects(anonymous.workspace.list({}), {
      code: "UNAUTHORIZED",
      message: "You must be logged in to access this resource",
    });
  });

  test("a public procedure lets anyone through, and only a public one", async () => {
    const base = os.$context<ORPCContext>();
    const forAnyone = base.meta(declareAccess({ callers: "anyone", kind: "read" }));
    const open = forAnyone.use(allowAnyone).handler(() => "reached");
    const callers: RequestPrincipal[] = [
      { kind: "anonymous" },
      { kind: "session", session: fakeSession({ userId: randomUUID() }) },
      {
        agentSessionId: randomUUID(),
        kind: "copilot",
        organizationId: randomUUID(),
        role: "member",
        sessionKind: "thread",
        userId: randomUUID(),
      },
    ];
    for (const principal of callers) {
      const context: ORPCContext = { headers: new Headers(), principal };
      assert.equal(await call(open, undefined, { context }), "reached", principal.kind);
    }
    const revoked: ORPCContext = {
      headers: new Headers(),
      principal: { kind: "rejected", message: "This API key has been revoked." },
    };
    await assert.rejects(call(open, undefined, { context: revoked }), {
      code: "UNAUTHORIZED",
      message: "This API key has been revoked.",
    });
    const context: ORPCContext = { headers: new Headers(), principal: { kind: "anonymous" } };
    const forPeople = base
      .meta(declareAccess({ callers: "people", kind: "read", reason: "Only in the app." }))
      .use(allowAnyone)
      .handler(() => "reached");
    await assert.rejects(call(forPeople, undefined, { context }), {
      code: "INTERNAL_SERVER_ERROR",
    });
    for (const misserved of [
      forAnyone.use(requireSession).handler(() => "reached"),
      forAnyone.use(requireWorkspace).handler(() => "reached"),
    ]) {
      await assert.rejects(call(misserved, undefined, { context }), {
        code: "INTERNAL_SERVER_ERROR",
        message: "This operation is open to anyone: it is served with allowAnyone.",
      });
    }
  });

  test("a refused credential hears why, whatever the procedure", async () => {
    const revoked = routerClientFor({
      kind: "rejected",
      message: "This API key has been revoked.",
    });
    for (const pending of [
      revoked.records.list({ object: "people", workspace: "" }),
      revoked.workspace.list({}),
    ]) {
      await assert.rejects(pending, {
        code: "UNAUTHORIZED",
        message: "This API key has been revoked.",
      });
    }
  });

  test("a scope refusal is worded for the credential the call acts with", () => {
    const cases: [Actor, string][] = [
      [
        { id: randomUUID(), name: "Script", type: "api_key" },
        "This key doesn't have the Write scope (write). Create a key with it.",
      ],
      [
        { id: randomUUID(), name: "Claude via Max", type: "oauth" },
        "This connection doesn't have the Write scope (write). Reconnect the app and allow it.",
      ],
      [
        { id: "enrich", name: "Enrich", type: "plugin" },
        "This plugin acts with the scope of the key or connected app that started it, which doesn't have the Write scope (write).",
      ],
    ];
    for (const [actor, message] of cases) {
      assert.equal(scopeRefusal(lacking(actor), "write"), message);
    }
    // Above the role's ceiling, no credential of theirs can get it.
    assert.equal(
      scopeRefusal(lacking({ id: randomUUID(), name: "Script", type: "api_key" }), "admin"),
      "This key doesn't have the Admin scope (admin). Only owners and admins hold it.",
    );
  });
});
