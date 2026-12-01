import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/member/member-schema";

import type { CredentialPrincipal } from "../orpc-context.ts";
import { grantRefusal, scopeRefusal } from "./procedure-access.ts";
import type { CredentialWorkspace } from "./workspace-context.ts";
import { credentialWorkspace, pluginWorkspace, sessionWorkspace } from "./workspace-context.ts";

const WORKSPACE_ID = "workspace-1";

const keyOf = (scope: Scope, creatorRole: MemberRole) =>
  ({
    key: {
      creatorId: "user-1",
      creatorRole,
      id: "key-1",
      name: "Script",
      scope,
      workspaceId: WORKSPACE_ID,
    },
    kind: "api_key",
  }) satisfies CredentialPrincipal;

const grantOf = (scope: Scope, role: MemberRole) =>
  ({
    grant: {
      connectedAppId: "consent-1",
      name: "Claude via Max",
      role,
      scope,
      userId: "user-1",
      workspaceId: WORKSPACE_ID,
    },
    kind: "connected_app",
  }) satisfies CredentialPrincipal;

const fillJob = (scope: Scope) =>
  ({
    agentSessionId: "session-1",
    kind: "agent_session",
    role: "owner",
    scope,
    sessionKind: "fill",
    userId: "user-1",
    workspaceId: WORKSPACE_ID,
  }) satisfies CredentialPrincipal;

describe("workspace context", () => {
  test("a session holds its role's ceiling", () => {
    const person = { email: "ada@example.com", id: "user-1", name: "Ada" };
    const asMember = sessionWorkspace(person, WORKSPACE_ID, "member");
    assert.equal(asMember.scope, "write");
    assert.deepEqual(asMember.actor, { id: "user-1", name: "Ada", kind: "user" });
    assert.equal(sessionWorkspace(person, WORKSPACE_ID, "admin").scope, "admin");
    assert.equal(sessionWorkspace(person, WORKSPACE_ID, "viewer").scope, "read");
  });

  test("a viewer's key, app, copilot and the plugins they start act with read at most", () => {
    assert.equal(credentialWorkspace(keyOf("write", "viewer")).scope, "read");
    assert.equal(credentialWorkspace(grantOf("admin", "viewer")).scope, "read");

    const copilot = credentialWorkspace({
      agentSessionId: "session-3",
      kind: "agent_session",
      role: "viewer",
      scope: null,
      sessionKind: "thread",
      userId: "user-1",
      workspaceId: WORKSPACE_ID,
    });

    assert.equal(copilot.scope, "read");
    const plugin = { id: "enrich", name: "Enrich" };
    const viewer = sessionWorkspace({ id: "u", name: "Vi" }, WORKSPACE_ID, "viewer");
    assert.equal(pluginWorkspace(plugin, viewer).scope, "read");
  });

  test("a viewer grants only read: what they'd allow above it names who may", () => {
    assert.equal(grantRefusal("viewer", "read", "allow"), null);
    assert.equal(
      grantRefusal("viewer", "write", "allow"),
      "Only owners, admins and members can allow Write (write).",
    );
    assert.equal(
      grantRefusal("member", "admin", "grant"),
      "Only owners and admins can grant Admin (admin).",
    );
  });

  test("a credential acts for its person, capped by their role now", () => {
    const cases: [string, CredentialPrincipal, CredentialWorkspace][] = [
      [
        "a member's admin key",
        keyOf("admin", "member"),
        {
          actor: { id: "key-1", name: "Script", kind: "api_key" },
          agentSession: null,
          role: "member",
          scope: "write",
          userId: "user-1",
          workspaceId: WORKSPACE_ID,
        },
      ],
      [
        "an owner's read grant",
        grantOf("read", "owner"),
        {
          actor: { id: "consent-1", name: "Claude via Max", kind: "connected_app" },
          agentSession: null,
          role: "owner",
          scope: "read",
          userId: "user-1",
          workspaceId: WORKSPACE_ID,
        },
      ],
      [
        "an admin's thread",
        {
          agentSessionId: "session-2",
          kind: "agent_session",
          role: "admin",
          scope: null,
          sessionKind: "thread",
          userId: "user-1",
          workspaceId: WORKSPACE_ID,
        },
        {
          actor: { id: "user-1", name: "Copilot", kind: "agent_session" },
          agentSession: { id: "session-2", kind: "thread" },
          role: "admin",
          scope: "admin",
          userId: "user-1",
          workspaceId: WORKSPACE_ID,
        },
      ],
      [
        "an owner's fill job started with write",
        fillJob("write"),
        {
          actor: { id: "user-1", name: "AI fill", kind: "agent_session" },
          agentSession: { id: "session-1", kind: "fill" },
          role: "owner",
          scope: "write",
          userId: "user-1",
          workspaceId: WORKSPACE_ID,
        },
      ],
    ];

    for (const [name, principal, expected] of cases) {
      assert.deepEqual(credentialWorkspace(principal), expected, name);
    }
  });

  test("plugin code acts for nobody", () => {
    const plugin = { id: "enrich", name: "Enrich" };
    assert.deepEqual(
      pluginWorkspace(plugin, sessionWorkspace({ id: "u", name: "Oz" }, WORKSPACE_ID, "owner")),
      {
        actor: { id: "enrich", name: "Enrich", kind: "plugin" },
        agentSession: null,
        role: null,
        scope: "write",
        userId: null,
        workspaceId: WORKSPACE_ID,
      },
    );
    assert.equal(
      pluginWorkspace(plugin, credentialWorkspace(keyOf("read", "owner"))).scope,
      "read",
    );
  });

  test("a scope refusal is worded for whoever lacks it", () => {
    const fromReadKey = pluginWorkspace(
      { id: "enrich", name: "Enrich" },
      credentialWorkspace(keyOf("read", "owner")),
    );

    const cases: [string, string][] = [
      [
        scopeRefusal(credentialWorkspace(keyOf("read", "owner")), "write"),
        "This key doesn't have the Write scope (write). Create a key with it.",
      ],
      [
        scopeRefusal(credentialWorkspace(grantOf("read", "owner")), "write"),
        "This connected app doesn't have the Write scope (write). Reconnect the app and allow it.",
      ],
      [
        scopeRefusal(fromReadKey, "write"),
        "This plugin acts with the scope of the key or connected app that started it, which doesn't have the Write scope (write).",
      ],
      [
        scopeRefusal(credentialWorkspace(fillJob("read")), "write"),
        "This agent session acts with the scope of the call that started it, which doesn't have the Write scope (write).",
      ],
      [
        scopeRefusal(credentialWorkspace(keyOf("write", "member")), "admin"),
        "This key doesn't have the Admin scope (admin). Only owners and admins hold it.",
      ],
    ];

    for (const [refusal, expected] of cases) {
      assert.equal(refusal, expected);
    }
  });
});
