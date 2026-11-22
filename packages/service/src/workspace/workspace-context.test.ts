import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

import type { CredentialPrincipal } from "../orpc-context";
import type { CredentialWorkspace } from "./workspace-context";
import { grantRefusal, scopeRefusal } from "./procedure-access";
import {
  credentialWorkspace,
  pluginWorkspace,
  sessionWorkspace,
  strongestRole,
} from "./workspace-context";

const ORG = "org-1";

const keyOf = (scope: Scope, creatorRole: MemberRole) =>
  ({
    key: {
      creatorId: "user-1",
      creatorRole,
      id: "key-1",
      name: "Script",
      organizationId: ORG,
      scope,
    },
    kind: "api_key",
  }) satisfies CredentialPrincipal;

const grantOf = (scope: Scope, role: MemberRole) =>
  ({
    grant: {
      consentId: "consent-1",
      name: "Claude via Max",
      organizationId: ORG,
      role,
      scope,
      userId: "user-1",
    },
    kind: "oauth",
  }) satisfies CredentialPrincipal;

const fillJob = (scope: Scope) =>
  ({
    agentSessionId: "session-1",
    kind: "agent",
    organizationId: ORG,
    role: "owner",
    scope,
    sessionKind: "fill",
    userId: "user-1",
  }) satisfies CredentialPrincipal;

describe("workspace context", () => {
  test("a session holds its role's ceiling", () => {
    const person = { email: "ada@example.com", id: "user-1", name: "Ada" };
    const asMember = sessionWorkspace(person, ORG, "member");
    assert.equal(asMember.scope, "write");
    assert.deepEqual(asMember.actor, { id: "user-1", name: "Ada", type: "user" });
    assert.equal(sessionWorkspace(person, ORG, "admin").scope, "admin");
    assert.equal(sessionWorkspace(person, ORG, "viewer").scope, "read");
  });

  test("a viewer's key, app, copilot and the plugins they start act with read at most", () => {
    assert.equal(credentialWorkspace(keyOf("write", "viewer")).scope, "read");
    assert.equal(credentialWorkspace(grantOf("admin", "viewer")).scope, "read");

    const copilot = credentialWorkspace({
      agentSessionId: "session-3",
      kind: "agent",
      organizationId: ORG,
      role: "viewer",
      sessionKind: "thread",
      userId: "user-1",
    });

    assert.equal(copilot.scope, "read");
    const plugin = { id: "enrich", name: "Enrich" };
    const viewer = sessionWorkspace({ id: "u", name: "Vi" }, ORG, "viewer");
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
    assert.equal(strongestRole("viewer"), "viewer");
    assert.equal(strongestRole("viewer,member"), "member");
    assert.equal(strongestRole("nobody"), "member");
  });

  test("a credential acts for its person, capped by their role now", () => {
    const cases: [string, CredentialPrincipal, CredentialWorkspace][] = [
      [
        "a member's admin key",
        keyOf("admin", "member"),
        {
          actor: { id: "key-1", name: "Script", type: "api_key" },
          agentSession: null,
          organizationId: ORG,
          role: "member",
          scope: "write",
          userId: "user-1",
        },
      ],
      [
        "an owner's read grant",
        grantOf("read", "owner"),
        {
          actor: { id: "consent-1", name: "Claude via Max", type: "oauth" },
          agentSession: null,
          organizationId: ORG,
          role: "owner",
          scope: "read",
          userId: "user-1",
        },
      ],
      [
        "an admin's thread",
        {
          agentSessionId: "session-2",
          kind: "agent",
          organizationId: ORG,
          role: "admin",
          sessionKind: "thread",
          userId: "user-1",
        },
        {
          actor: { id: "user-1", name: "Copilot", type: "agent" },
          agentSession: { id: "session-2", kind: "thread" },
          organizationId: ORG,
          role: "admin",
          scope: "admin",
          userId: "user-1",
        },
      ],
      [
        "an owner's fill job started with write",
        fillJob("write"),
        {
          actor: { id: "user-1", name: "AI fill", type: "agent" },
          agentSession: { id: "session-1", kind: "fill" },
          organizationId: ORG,
          role: "owner",
          scope: "write",
          userId: "user-1",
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
      pluginWorkspace(plugin, sessionWorkspace({ id: "u", name: "Oz" }, ORG, "owner")),
      {
        actor: { id: "enrich", name: "Enrich", type: "plugin" },
        agentSession: null,
        organizationId: ORG,
        role: null,
        scope: "write",
        userId: null,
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
        "This connection doesn't have the Write scope (write). Reconnect the app and allow it.",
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
