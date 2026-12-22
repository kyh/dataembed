import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { call, getRouter, os, Procedure, walkProcedureContractsSync } from "@orpc/server";
import { accessAt, contract } from "@repo/contract";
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
import { excludedOperations, procedureAt, toolNameOf } from "@repo/contract/agent-catalog";
import { PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import { actsInWorkspace, workspaceInput } from "@repo/contract/base";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { members, users, workspaces } from "@repo/db/drizzle-schema-auth";

import { findAgentTool } from "../agent-tools/registry.ts";
import { isORPCError } from "../error-status.ts";
import type { ORPCContext, RequestPrincipal } from "../orpc-context.ts";
import { allowAnyone, requireSession, requireWorkspace } from "../orpc.ts";
import { appRouter } from "../root-router.ts";
import { createAgentSession } from "../testing/agent-sessions.ts";
import { connectTestApp } from "../testing/connected-apps.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { createRecord } from "../testing/records.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { fakeSession } from "../testing/session.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
  insertTestKey,
  membershipOf,
  setMemberRole,
} from "../testing/workspace.fixture.ts";
import { NOT_A_MEMBER_MESSAGE } from "./resolve-workspace.ts";

type Client = ReturnType<typeof routerClientFor>;

const CASES: {
  call: (client: Client, workspace: string) => Promise<object>;
  path: [string, string];
}[] = [
  {
    call: async (client, workspace) =>
      await client.records.get({ object: "", recordId: "", workspace }),
    path: ["records", "get"],
  },
  {
    call: async (client, workspace) =>
      await client.records.delete({ object: "", recordIds: [], workspace }),
    path: ["records", "delete"],
  },
  {
    call: async (client, workspace) => await client.objects.get({ object: "", workspace }),
    path: ["objects", "get"],
  },
  {
    call: async (client, workspace) =>
      await client.actions.run({ actionId: "", pluginId: "", workspace }),
    path: ["actions", "run"],
  },
  {
    call: async (client, workspace) => await client.dataSources.sync({ dataSource: "", workspace }),
    path: ["dataSources", "sync"],
  },
  {
    call: async (client, workspace) => await client.invitations.list({ workspace }),
    path: ["invitations", "list"],
  },
  {
    call: async (client, workspace) =>
      await client.dataSources.updateConnection({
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
    call: async (client, workspace) => await client.plugins.get({ pluginId: "", workspace }),
    path: ["plugins", "get"],
  },
  {
    call: async (client) => await client.invitations.get({ invitationId: "" }),
    path: ["invitations", "get"],
  },
  { call: async (client) => await client.waitlist.join({ email: "" }), path: ["waitlist", "join"] },
  {
    call: async (client, workspace) =>
      await client.workspaces.delete({ confirmName: "", workspace }),
    path: ["workspaces", "delete"],
  },
  {
    call: async (client, workspace) => await client.workspaces.leave({ workspace }),
    path: ["workspaces", "leave"],
  },
  {
    call: async (client, workspace) => await client.connectedApps.revoke({ app: "", workspace }),
    path: ["connectedApps", "revoke"],
  },
  {
    call: async (client, workspace) =>
      await client.approvals.approve({ approvalId: "", workspace }),
    path: ["approvals", "approve"],
  },
  {
    call: async (client, workspace) => await client.allowances.list({ workspace }),
    path: ["allowances", "list"],
  },
];

const declared = (path: readonly string[]) => {
  const access = accessAt(path);
  assert.ok(access, `${path.join(".")} declares no access`);

  return access;
};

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
        access.adminOnly === true ? "admins" : "anyone",
      ].join(" / ")
    : ["agents", access.scope, access.ownerOnly === true ? "owners" : "anyone"].join(" / ");
};

interface Principal {
  credential: "connected app" | "key" | null;
  keyScope: Scope | null;
  label: string;
  person: boolean;
  principal: RequestPrincipal;
  role: MemberRole;
}

const refusal = (principal: Principal, access: Access) => {
  if (access.callers === "anyone") {
    return null;
  }

  if (access.callers === "people") {
    if (!principal.person) {
      return access.reason;
    }

    return access.adminOnly === true && !scopeReaches(roleCeiling(principal.role), "admin")
      ? "Only workspace owners and admins can do this. Ask an owner or admin."
      : null;
  }

  if (principal.person && access.forOneself === true) {
    return null;
  }

  if (access.ownerOnly === true && principal.role !== "owner") {
    return "Only a workspace owner can do this.";
  }

  if (!scopeReaches(roleCeiling(principal.role), access.scope)) {
    return access.scope === "admin"
      ? "Only workspace owners and admins can do this. Ask an owner or admin."
      : VIEWERS_ONLY_READ;
  }

  if (principal.keyScope !== null && !scopeReaches(principal.keyScope, access.scope)) {
    const hint =
      principal.credential === "connected app"
        ? "Reconnect the app and allow it."
        : "Create a key with it.";

    return `This ${principal.credential ?? "call"} doesn't have the ${scopeInfo(access.scope).label} scope (${access.scope}). ${hint}`;
  }

  return null;
};

const VIEWERS_ONLY_READ =
  "Viewers read the workspace and change nothing in it. Ask an owner or admin to make you a member.";

const outcome = async (pending: Promise<object>) => {
  try {
    await pending;

    return { code: "ok", message: "" };
  } catch (error) {
    if (isORPCError(error)) {
      return { code: error.code, message: error.message };
    }

    throw error;
  }
};

describe("access middleware", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  const people: Record<MemberRole, string> = { admin: "", member: "", owner: "", viewer: "" };
  const sessions: Record<MemberRole, string> = { admin: "", member: "", owner: "", viewer: "" };
  const keys: Record<MemberRole, string> = { admin: "", member: "", owner: "", viewer: "" };
  const apps: Record<MemberRole, string> = { admin: "", member: "", owner: "", viewer: "" };
  const connectedAppsByRole = new Map<MemberRole, Awaited<ReturnType<typeof connectTestApp>>>();
  const extraUsers: string[] = [];
  const extraWorkspaces: string[] = [];

  const join = async (role: MemberRole) => {
    const userId = await addMember(fixture.workspaceId, role);
    extraUsers.push(userId);

    return userId;
  };

  const keepStanding = async (userId: string, role: MemberRole) => {
    const membership = await db.query.members.findFirst({
      where: { userId, workspaceId: fixture.workspaceId },
    });

    if (!membership) {
      await db.insert(members).values({
        createdAt: new Date(),
        id: randomUUID(),
        role,
        userId,
        workspaceId: fixture.workspaceId,
      });
    }

    await connectedAppsByRole.get(role)?.reconnect();
  };

  const keyOf = (role: MemberRole, scope: Scope) =>
    ({
      credential: "key",
      keyScope: scope,
      label: `${role}'s key with ${scope}`,
      person: false,
      principal: {
        key: {
          creatorId: people[role],
          creatorRole: role,
          id: keys[role],
          name: "Script",
          scope,
          workspaceId: fixture.workspaceId,
        },
        kind: "api_key",
      },
      role,
    }) satisfies Principal;

  const connectedAppOf = (role: MemberRole, scope: Scope) =>
    ({
      credential: "connected app",
      keyScope: scope,
      label: `${role}'s connected app with ${scope}`,
      person: false,
      principal: {
        grant: {
          connectedAppId: apps[role],
          name: "Claude via Someone",
          role,
          scope,
          userId: people[role],
          workspaceId: fixture.workspaceId,
        },
        kind: "connected_app",
      },
      role,
    }) satisfies Principal;

  const signedIn = (role: MemberRole) =>
    ({
      credential: null,
      keyScope: null,
      label: `${role} signed in`,
      person: true,
      principal: {
        kind: "user",
        session: fakeSession({ userId: people[role] }),
      },
      role,
    }) satisfies Principal;

  const copilotOf = (role: MemberRole) =>
    ({
      credential: null,
      keyScope: null,
      label: `${role}'s copilot`,
      person: false,
      principal: {
        agentSessionId: sessions[role],
        kind: "agent_session",
        role,
        scope: null,
        sessionKind: "thread",
        userId: people[role],
        workspaceId: fixture.workspaceId,
      },
      role,
    }) satisfies Principal;

  const adminsCopilotSync = async (role: MemberRole) =>
    await routerClientFor({
      agentSessionId: sessions.admin,
      kind: "agent_session",
      role,
      scope: null,
      sessionKind: "thread",
      userId: people.admin,
      workspaceId: fixture.workspaceId,
    }).dataSources.sync({ dataSource: "", workspace: fixture.slug });

  before(async () => {
    fixture = await createTestWorkspace("Owner");
    await connectSalesDemo(fixture.workspaceId);
    people.owner = fixture.userId;
    people.admin = await join("admin");
    people.member = await join("member");
    people.viewer = await join("viewer");
    const roles: readonly MemberRole[] = ["admin", "member", "owner", "viewer"];

    await runInOrder(roles, async (role) => {
      const userId = people[role];
      const { workspaceId } = fixture;
      sessions[role] = await createAgentSession(workspaceId, userId);
      const memberId = await membershipOf(workspaceId, userId);
      const key = await insertTestKey({ memberId, userId, workspaceId }, "read");
      keys[role] = key.id;
      const app = await connectTestApp({ userId, workspaceId }, "Claude via Someone");
      apps[role] = app.connectedAppId;
      connectedAppsByRole.set(role, app);
    });
  });

  after(async () => {
    await Promise.all(
      [...connectedAppsByRole.values()].map(async (app) => {
        await app.remove();
      }),
    );

    if (extraWorkspaces.length > 0) {
      await db.delete(workspaces).where(inArray(workspaces.id, extraWorkspaces));
    }

    await runInOrder(extraUsers, async (userId) => {
      await db.delete(users).where(eq(users.id, userId));
    });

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
    const roles: MemberRole[] = ["viewer", "member", "admin", "owner"];

    const principals = roles.flatMap((role) => [
      signedIn(role),
      copilotOf(role),
      keyOf(role, "read"),
      keyOf(role, DEFAULT_KEY_SCOPE),
      keyOf(role, "admin"),
      connectedAppOf(role, "read"),
      connectedAppOf(role, roleCeiling(role)),
      connectedAppOf(role, "admin"),
    ]);

    await runInOrder(principals, async (principal) => {
      const client = routerClientFor(principal.principal);

      await runInOrder(CASES, async (testCase) => {
        const where = `${principal.label} → ${testCase.path.join(".")}`;
        const access = declared(testCase.path);
        const expected = refusal(principal, access);
        const result = await outcome(testCase.call(client, fixture.slug));
        await keepStanding(people[principal.role], principal.role);

        if (expected === null) {
          const runs = principal.person || !isIrreversible(access) ? "ok" : PENDING_APPROVAL;
          assert.ok([runs, "BAD_REQUEST"].includes(result.code), `${where}: ${result.message}`);
        } else {
          assert.deepEqual(result, { code: "FORBIDDEN", message: expected }, where);
        }
      });
    });
  });

  test("a signed-in person acts only in a workspace they belong to; nothing is made for them", async () => {
    const userId = randomUUID();
    await db.insert(users).values({ email: `${userId}@example.com`, id: userId, name: "Nomad" });
    extraUsers.push(userId);

    const nomad: RequestPrincipal = {
      kind: "user",
      session: fakeSession({ name: "Nomad", userId }),
    };

    const client = routerClientFor(nomad);
    const { workspaces: listed } = await client.workspaces.list({});
    assert.deepEqual(listed, []);
    assert.deepEqual(await outcome(client.workspaces.get({ workspace: fixture.slug })), {
      code: "FORBIDDEN",
      message: NOT_A_MEMBER_MESSAGE,
    });
    assert.deepEqual(await db.select().from(members).where(eq(members.userId, userId)), []);
  });

  test("keys, connected apps and the copilot act only in their own workspace", async () => {
    const other = await createTestWorkspace("Elsewhere");
    extraWorkspaces.push(other.workspaceId);
    extraUsers.push(other.userId);

    await runInOrder(
      [keyOf("owner", "read"), connectedAppOf("owner", "read"), copilotOf("owner")],
      async (principal) => {
        const client = routerClientFor(principal.principal);
        const { workspace } = await client.workspaces.get({ workspace: fixture.slug });
        assert.equal(workspace.id, fixture.workspaceId, principal.label);

        await runInOrder([other.slug, "nowhere-abcdef"], async (named) => {
          assert.deepEqual(
            await outcome(client.workspaces.get({ workspace: named })),
            {
              code: "FORBIDDEN",
              message: `This credential acts only in its own workspace: name it as "workspace": "${fixture.slug}".`,
            },
            `${principal.label} naming ${named}`,
          );
        });
      },
    );
  });

  test("role goes before scope: a member's key holding admin hears to ask an admin", async () => {
    const client = routerClientFor(keyOf("member", "admin").principal);
    await assert.rejects(client.invitations.list({ workspace: fixture.slug }), {
      code: "FORBIDDEN",
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    });
  });

  test("a viewer's key or app holding write hears that viewers only read, and reads", async () => {
    await runInOrder(
      [keyOf("viewer", "write"), connectedAppOf("viewer", "admin")],
      async (principal) => {
        const client = routerClientFor(principal.principal);
        await assert.rejects(
          client.records.delete({ object: "companies", recordIds: ["x"], workspace: fixture.slug }),
          { code: "FORBIDDEN", message: VIEWERS_ONLY_READ },
          principal.label,
        );
        const { objects } = await client.objects.list({ workspace: fixture.slug });
        assert.ok(objects.length > 0, principal.label);

        for (const object of objects) {
          assert.equal(object.writeAccess.update.allowed, false, object.slug);
        }
      },
    );
  });

  test("a viewer keeps their own view changes and undoes them in person; their copilot and keys can't", async () => {
    const viewer = routerClientFor(signedIn("viewer").principal);
    const workspace = fixture.slug;
    const { views } = await viewer.objects.get({ object: "companies", workspace });
    const [first] = views;
    assert.ok(first);

    const tweak = {
      config: { rowHeight: "tall" as const },
      object: "companies",
      view: first.id,
      workspace,
    };

    const { activityIds, view } = await viewer.views.update(tweak);
    assert.equal(view.config.rowHeight, "tall");
    assert.ok(activityIds.length > 0);
    await viewer.activity.undo({ activityIds, workspace });
    const { views: undone } = await viewer.objects.get({ object: "companies", workspace });
    assert.notEqual(undone.find((one) => one.id === first.id)?.config.rowHeight, "tall");

    await runInOrder([copilotOf("viewer"), keyOf("viewer", "write")], async (principal) => {
      assert.deepEqual(
        await outcome(routerClientFor(principal.principal).views.update(tweak)),
        { code: "FORBIDDEN", message: VIEWERS_ONLY_READ },
        principal.label,
      );
    });

    assert.deepEqual(await outcome(viewer.views.saveForEveryone({ ...tweak })), {
      code: "FORBIDDEN",
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    });
  });

  test("a member's read key is told no record takes its writes; their write key is not", async () => {
    const read = routerClientFor(keyOf("member", "read").principal);
    const write = routerClientFor(keyOf("member", "write").principal);
    const readList = await read.objects.list({ workspace: fixture.slug });
    const writeList = await write.objects.list({ workspace: fixture.slug });
    const [readable] = readList.objects;
    const [writable] = writeList.objects;
    assert.ok(readable && writable);

    assert.deepEqual(readable.writeAccess.update, {
      allowed: false,
      message:
        "Read-only for you: viewers, and keys or apps with the Read scope, change no records.",
      reason: "read_scope",
    });

    assert.equal(writable.writeAccess.update.allowed, true);

    const { fields } = await read.objects.get({
      object: readable.slug,
      workspace: fixture.slug,
    });

    assert.ok(fields.every((field) => !field.writable.update));
  });

  test("a procedure that declares no access is refused to everyone", async () => {
    const context: ORPCContext = {
      headers: new Headers(),
      principal: signedIn("owner").principal,
    };

    const base = os.$context<ORPCContext>();

    await runInOrder(
      [
        base.use(requireWorkspace).handler(() => "reached"),
        base.use(requireSession).handler(() => "reached"),
        base.use(allowAnyone).handler(() => "reached"),
      ],
      async (undeclared) => {
        await assert.rejects(call(undeclared, undefined, { context }), {
          code: "INTERNAL_SERVER_ERROR",
          message: "This operation declares no access, so nobody may call it.",
        });
      },
    );
  });

  test("a request resolves each workspace it names once, however many procedures it calls", async () => {
    const request = routerClientFor(signedIn("member").principal);
    const workspace = fixture.slug;

    const refused = {
      code: "FORBIDDEN",
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    };

    assert.deepEqual(await outcome(request.invitations.list({ workspace })), refused);
    await setMemberRole(fixture.workspaceId, people.member, "admin");

    try {
      assert.deepEqual(await outcome(request.invitations.list({ workspace })), refused);
      const other = await createTestWorkspace("Other");
      extraWorkspaces.push(other.workspaceId);
      extraUsers.push(other.userId);
      assert.deepEqual(await outcome(request.workspaces.get({ workspace: other.slug })), {
        code: "FORBIDDEN",
        message: NOT_A_MEMBER_MESSAGE,
      });
      const next = routerClientFor(signedIn("member").principal);
      const promoted = await outcome(next.invitations.list({ workspace }));
      assert.equal(promoted.code, "ok");
    } finally {
      await setMemberRole(fixture.workspaceId, people.member, "member");
    }
  });

  test("the copilot acts with the role its session's request was checked with", async () => {
    const asAdmin = await outcome(adminsCopilotSync("admin"));
    assert.equal(asAdmin.code, "BAD_REQUEST");
    assert.deepEqual(await outcome(adminsCopilotSync("member")), {
      code: "FORBIDDEN",
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    });
  });

  test("an excluded operation refuses every agent with its reason, before reading input", async () => {
    const agents = [copilotOf("owner"), keyOf("owner", "admin"), connectedAppOf("owner", "admin")];

    const inputs = [
      { malformed: true, workspace: fixture.slug },
      { malformed: true },
      { workspace: "nowhere-abcdef" },
    ];

    const excluded = excludedOperations();
    assert.ok(excluded.length > 0);

    await runInOrder(excluded, async (operation) => {
      const where = operation.path.join(".");
      assert.equal(findAgentTool(toolNameOf(operation.path)), undefined, where);
      const procedure = getRouter(appRouter, operation.path);
      assert.ok(procedure instanceof Procedure, where);

      await runInOrder(agents, async (agent) => {
        const context: ORPCContext = { headers: new Headers(), principal: agent.principal };

        await runInOrder(inputs, async (input) => {
          await assert.rejects(
            call(procedure, input, { context }),
            { code: "FORBIDDEN", message: operation.access.reason },
            `${agent.label} → ${where} with ${JSON.stringify(input)}`,
          );
        });
      });
    });
  });

  test("a read key reads the workspace's activity and its summary", async () => {
    await createRecord(fixture.workspace, { object: "companies", values: { name: "Busy Co" } });
    const reader = routerClientFor(keyOf("owner", "read").principal);
    const summary = await reader.workspaces.get({ workspace: fixture.slug });
    assert.equal(summary.workspace.role, "owner");
    const { entries } = await reader.activity.list({ workspace: fixture.slug });
    assert.ok(entries.length > 0);
  });
});

describe("callers without a credential", () => {
  test("an anonymous caller is told to sign in, before its input is validated", async () => {
    const anonymous = routerClientFor({ kind: "anonymous" });
    await assert.rejects(anonymous.records.list({ limit: 0, object: "", workspace: "" }), {
      code: "UNAUTHORIZED",
      message: "You must be logged in to access this resource",
    });
    await assert.rejects(anonymous.workspaces.list({}), {
      code: "UNAUTHORIZED",
      message: "You must be logged in to access this resource",
    });
  });

  test("a public procedure lets anyone through", async () => {
    const base = os.$context<ORPCContext>();
    const forAnyone = base.meta(declareAccess({ callers: "anyone", kind: "read" }));
    const open = forAnyone.use(allowAnyone).handler(() => "reached");

    const callers: RequestPrincipal[] = [
      { kind: "anonymous" },
      { kind: "user", session: fakeSession({ userId: randomUUID() }) },
      {
        agentSessionId: randomUUID(),
        kind: "agent_session",
        role: "member",
        scope: null,
        sessionKind: "thread",
        userId: randomUUID(),
        workspaceId: randomUUID(),
      },
    ];

    await runInOrder(callers, async (principal) => {
      const context: ORPCContext = { headers: new Headers(), principal };
      assert.equal(await call(open, undefined, { context }), "reached", principal.kind);
    });

    const revoked: ORPCContext = {
      headers: new Headers(),
      principal: { kind: "rejected", message: "This API key has been revoked." },
    };

    await assert.rejects(call(open, undefined, { context: revoked }), {
      code: "UNAUTHORIZED",
      message: "This API key has been revoked.",
    });
  });

  test("a procedure served by the wrong middleware fails closed, naming the right one", async () => {
    const base = os.$context<ORPCContext>();
    const anyone = base.meta(declareAccess({ callers: "anyone", kind: "read" }));

    const people = base.meta(
      declareAccess({ callers: "people", kind: "read", reason: "Only in the app." }),
    );

    const agents = base.meta(declareAccess({ callers: "agents", kind: "read", scope: "read" }));
    const context: ORPCContext = { headers: new Headers(), principal: { kind: "anonymous" } };

    const rows: [() => Promise<string>, string][] = [
      [
        async () =>
          await call(
            anyone.use(requireWorkspace).handler(() => "reached"),
            undefined,
            { context },
          ),
        "This operation is served with allowAnyone.",
      ],
      [
        async () =>
          await call(
            people.use(allowAnyone).handler(() => "reached"),
            undefined,
            { context },
          ),
        "This operation is served with requireSession.",
      ],
      [
        async () =>
          await call(
            people
              .use(requireSession)
              .input(workspaceInput)
              .handler(() => "reached"),
            { workspace: "acme" },
            { context },
          ),
        "This operation is served with requireWorkspace.",
      ],
      [
        async () =>
          await call(
            agents.use(requireSession).handler(() => "reached"),
            undefined,
            { context },
          ),
        "This operation's access fits no middleware, so nobody may call it.",
      ],
    ];

    await runInOrder(rows, async ([misserved, message]) => {
      await assert.rejects(misserved(), { code: "INTERNAL_SERVER_ERROR", message });
    });
  });

  test("a refused credential hears why, whatever the procedure", async () => {
    const revoked = routerClientFor({
      kind: "rejected",
      message: "This API key has been revoked.",
    });

    await runInOrder(
      [revoked.records.list({ object: "people", workspace: "" }), revoked.workspaces.list({})],
      async (pending) => {
        await assert.rejects(pending, {
          code: "UNAUTHORIZED",
          message: "This API key has been revoked.",
        });
      },
    );
  });
});
