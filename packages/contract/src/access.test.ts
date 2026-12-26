import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Access } from "./access.ts";
import {
  highestScope,
  isIrreversible,
  opensToVisitors,
  roleCeiling,
  roleRefusal,
  scopeReaches,
  scopesUpTo,
} from "./access.ts";
import { agentCatalog, invalidationsOf, leavesWorkspace, procedureAt } from "./agent-catalog.ts";
import { actsInWorkspace } from "./base.ts";
import { accessAt, contract } from "./index.ts";

interface Declared {
  access: Access;
  path: string;
  takesSecret: boolean;
}

const SECRET_TAKERS = new Set(
  agentCatalog()
    .filter((tool) => tool.writeOnly.length > 0)
    .map((tool) => tool.path.join(".")),
);

const declared: Declared[] = Object.entries(contract).flatMap(([namespace, router]) =>
  Object.keys(router).map((name) => {
    const path = `${namespace}.${name}`;
    const access = accessAt([namespace, name]);
    assert.ok(access, `${path} declares no access`);

    return { access, path, takesSecret: SECRET_TAKERS.has(path) };
  }),
);

const IRREVERSIBLE_NAMESPACES = new Set([
  "apiKeys",
  "bridges",
  "connectedApps",
  "invitations",
  "members",
  "workspaces",
]);

const DELETE_VERBS = new Set(["delete", "disconnect"]);

const UNDONE_DELETES = new Set(["views.delete", "savedQueries.delete"]);

const UNDONE_INSTALLS = new Set(["workspaces.install"]);

const KEY_CHANGES = new Set(["objects.setKey"]);

const PEOPLE_ADMIN_ONLY = [
  "allowances.revoke",
  "approvals.approve",
  "approvals.reject",
  "mcpServers.check",
  "mcpServers.create",
  "mcpServers.delete",
  "mcpServers.update",
];

const FOR_ONESELF = [
  "activity.undo",
  "connectedApps.list",
  "connectedApps.revoke",
  "layouts.update",
  "savedQueries.delete",
  "savedQueries.save",
  "views.update",
  "workspaces.leave",
];

const ACCESS_GRANTS = new Set(["waitlist.approve"]);

const APPROVALS = new Set(["approvals.approve"]);

const STARTS_SPENDING = new Set(["automations.create", "automations.update", "automations.resume"]);

const WRITE_ACCESS_CHANGES = ["objects.setKey", "dataSources.sync", "dataSources.updateConnection"];

const SCHEMA_WRITES = ["objects.update", "objects.setKey", "fields.update", "dataSources.sync"];

const refetches = (targets: readonly string[], read: string) => {
  const [namespace] = read.split(".");

  return targets.some((target) => target === read || target === namespace);
};

const irreversibleByRule = ({ access, path, takesSecret }: Declared) => {
  const [namespace = "", name = ""] = path.split(".");

  return (
    access.kind === "write" &&
    !UNDONE_INSTALLS.has(path) &&
    (IRREVERSIBLE_NAMESPACES.has(namespace) ||
      (DELETE_VERBS.has(name) && !UNDONE_DELETES.has(path)) ||
      KEY_CHANGES.has(path) ||
      ACCESS_GRANTS.has(path) ||
      APPROVALS.has(path) ||
      STARTS_SPENDING.has(path) ||
      takesSecret)
  );
};

describe("access", () => {
  test("write ⊇ read and admin ⊇ write; viewers reach read, members write, owners and admins admin", () => {
    assert.equal(scopeReaches("admin", "read"), true);
    assert.equal(scopeReaches("write", "read"), true);
    assert.equal(scopeReaches("read", "write"), false);
    assert.equal(scopeReaches("write", "admin"), false);
    assert.equal(roleCeiling("viewer"), "read");
    assert.equal(roleCeiling("member"), "write");
    assert.equal(roleCeiling("admin"), "admin");
    assert.equal(roleCeiling("owner"), "admin");
    assert.equal(roleCeiling(null), "write");
    assert.deepEqual(scopesUpTo("write"), ["read", "write"]);
    assert.equal(highestScope(["offline_access", "read", "write"]), "write");
    assert.equal(highestScope(["records:read", "schema:write"]), null);
  });

  test("an agent tool holds callers to its role; who else may call is no role's", () => {
    const adminTool: Access = { callers: "agents", kind: "read", scope: "admin" };
    const ownersTool: Access = { callers: "agents", kind: "read", ownerOnly: true, scope: "admin" };
    const writeTool: Access = { callers: "agents", kind: "read", scope: "write" };
    assert.equal(roleRefusal(writeTool, "member"), null);
    assert.equal(roleRefusal(writeTool, "viewer"), "members");
    assert.equal(roleRefusal({ ...writeTool, scope: "read" }, "viewer"), null);
    assert.equal(roleRefusal(adminTool, "viewer"), "admins");
    assert.equal(roleRefusal(writeTool, null), null);
    assert.equal(roleRefusal(adminTool, "member"), "admins");
    assert.equal(roleRefusal(adminTool, null), "admins");
    assert.equal(roleRefusal(adminTool, "admin"), null);
    assert.equal(roleRefusal(ownersTool, "admin"), "owners");
    assert.equal(roleRefusal(ownersTool, "owner"), null);
    const peopleOnly: Access = { callers: "people", kind: "read", reason: "In Settings." };
    assert.equal(roleRefusal(peopleOnly, null), null);
    assert.equal(roleRefusal(peopleOnly, "viewer"), null);
    assert.equal(roleRefusal({ ...peopleOnly, adminOnly: true }, "member"), "admins");
    assert.equal(roleRefusal({ ...peopleOnly, adminOnly: true }, null), "admins");
    assert.equal(roleRefusal({ ...peopleOnly, adminOnly: true }, "admin"), null);
    assert.equal(roleRefusal({ callers: "anyone", kind: "read" }, "member"), null);
  });

  test("what a person does for themselves alone is theirs in person whatever their role, never above write", () => {
    const marked = declared.flatMap(({ access, path }) =>
      access.callers === "agents" && access.forOneself === true ? [path] : [],
    );

    assert.deepEqual(marked.toSorted(), FOR_ONESELF);

    for (const path of FOR_ONESELF) {
      const access = accessAt(path.split("."));
      assert.ok(access?.callers === "agents" && access.scope === "write", path);
      assert.equal(roleRefusal(access, "viewer"), "members", path);
    }
  });

  test("what only a person may do is an owner's or admin's where it decides for the workspace", () => {
    const marked = declared.flatMap(({ access, path }) =>
      access.callers === "people" && access.adminOnly === true ? [path] : [],
    );

    assert.deepEqual(marked.toSorted(), PEOPLE_ADMIN_ONLY);
  });

  test("an exclusion says why", () => {
    for (const { access, path } of declared) {
      if (access.callers === "people") {
        assert.ok(access.reason.trim().length > 20, `${path} gives no reason`);
      }
    }
  });

  test("a read-scope credential never writes, and only admin-scope procedures are owner-only", () => {
    for (const { access, path } of declared) {
      if (access.callers === "agents") {
        if (access.kind === "write") {
          assert.notEqual(access.scope, "read", path);
        }

        if (access.ownerOnly === true) {
          assert.equal(access.scope, "admin", path);
        }
      }
    }
  });

  test("only the admin scope takes secrets", () => {
    const secretTakers = declared.filter((entry) => entry.takesSecret);

    for (const { access, path } of secretTakers) {
      assert.ok(access.callers === "agents" && access.scope === "admin", path);
    }

    assert.deepEqual(secretTakers.map(({ path }) => path).toSorted(), [
      "dataSources.connect",
      "dataSources.setPassword",
      "dataSources.testConnection",
      "dataSources.updateConnection",
      "viewLinks.publish",
    ]);
  });

  test("irreversible marks deletes, an object's key, credentials, team, workspace, letting in and what starts AI spending on its own", () => {
    const paths = new Set(declared.map(({ path }) => path));

    for (const path of [
      ...UNDONE_DELETES,
      ...UNDONE_INSTALLS,
      ...KEY_CHANGES,
      ...ACCESS_GRANTS,
      ...APPROVALS,
      ...STARTS_SPENDING,
    ]) {
      assert.ok(paths.has(path), `${path} is gone: update the rule`);
    }

    for (const entry of declared) {
      assert.equal(isIrreversible(entry.access), irreversibleByRule(entry), entry.path);
    }
  });

  test("a write invalidates reads: whole namespaces, or read procedures; a read none", () => {
    for (const { access, path } of declared) {
      if (access.kind === "read") {
        assert.equal("invalidates" in access, false, path);
        continue;
      }

      assert.ok(access.invalidates.length > 0, path);

      for (const target of access.invalidates) {
        const [namespace = "", procedure, ...rest] = target.split(".");
        assert.ok(namespace in contract && rest.length === 0, `${path}: ${target}`);

        if (procedure === undefined) {
          assert.ok(
            declared.some(
              (one) => one.access.kind === "read" && one.path.startsWith(`${namespace}.`),
            ),
            `${path}: ${target} has no reads`,
          );
        } else {
          assert.equal(accessAt([namespace, procedure])?.kind, "read", `${path}: ${target}`);
        }
      }
    }

    assert.deepEqual(invalidationsOf(["records", "list"]), []);
    assert.deepEqual(invalidationsOf(["not", "a_procedure"]), []);
  });

  test("what changes an object's write refusals refetches the actions it offers", () => {
    for (const path of WRITE_ACCESS_CHANGES) {
      const targets = invalidationsOf(path.split("."));
      assert.ok(targets.length > 0, `${path} is gone: update the list`);
      assert.ok(refetches(targets, "actions.list"), path);
    }
  });

  test("what changes how an object's records read refetches every records read", () => {
    const recordReads = declared.filter(
      ({ access, path }) => access.kind === "read" && path.startsWith("records."),
    );

    for (const path of SCHEMA_WRITES) {
      const targets = invalidationsOf(path.split("."));
      assert.ok(targets.length > 0, `${path} is gone: update the list`);

      for (const read of recordReads) {
        assert.ok(refetches(targets, read.path), `${path} misses ${read.path}`);
      }
    }
  });

  test("reordering objects refetches the search, which reads the first objects in that order", () => {
    assert.ok(refetches(invalidationsOf(["objects", "reorder"]), "records.search"));
  });

  test("an undo refetches every read an undoable write does: it writes their before back", () => {
    const undo = invalidationsOf(["activity", "undo"]);

    for (const { access, path } of declared) {
      if (
        access.kind === "write" &&
        access.invalidates.includes("activity") &&
        !isIrreversible(access)
      ) {
        for (const target of access.invalidates) {
          assert.ok(refetches(undo, target), `activity.undo misses ${path}'s ${target}`);
        }
      }
    }
  });

  test("leaving or deleting the workspace takes the person out of it; nothing else does", () => {
    const leaving = declared.filter(({ path }) => leavesWorkspace(path.split(".")));
    assert.deepEqual(leaving.map(({ path }) => path).toSorted(), [
      "workspaces.delete",
      "workspaces.leave",
    ]);
    assert.equal(leavesWorkspace(["not", "a_procedure"]), false);
  });

  test("every procedure acts in the workspace its input names, but a person's own few and the waitlist's", () => {
    const outside = declared.filter(({ path }) => {
      const [namespace = "", procedure = ""] = path.split(".");

      return !actsInWorkspace(procedureAt([namespace, procedure]));
    });

    for (const { access, path } of outside) {
      assert.notEqual(access.callers, "agents", path);
    }

    for (const { access, path } of declared) {
      if (access.callers === "anyone") {
        assert.ok(
          outside.some((entry) => entry.path === path),
          `${path} is public in a workspace`,
        );
      }
    }

    assert.deepEqual(outside.map(({ path }) => path).toSorted(), [
      "invitations.accept",
      "invitations.decline",
      "invitations.get",
      "viewLinks.unlock",
      "waitlist.approve",
      "waitlist.join",
      "waitlist.list",
      "workspaces.create",
      "workspaces.list",
    ]);
  });

  test("a visitor to the public demo has these reads and their own copilot threads, and nothing else", () => {
    assert.deepEqual(
      declared.flatMap(({ access, path }) => (opensToVisitors(access) ? [path] : [])).toSorted(),
      [
        "layouts.get",
        "objects.get",
        "objects.list",
        "plugins.get",
        "plugins.list",
        "records.aggregate",
        "records.get",
        "records.list",
        "records.related",
        "records.search",
        "threads.delete",
        "threads.events",
        "threads.get",
        "threads.interrupt",
        "threads.list",
        "threads.sendMessage",
        "threads.start",
        "workspaces.describe",
        "workspaces.get",
      ],
    );
  });

  test("destructive is a hint, not irreversible: a view delete is undone", () => {
    const viewDelete = declared.find(({ path }) => path === "views.delete");
    assert.ok(viewDelete?.access.destructive);
    assert.equal(isIrreversible(viewDelete.access), false);
  });
});
