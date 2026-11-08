import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { getAccess, isIrreversible } from "@repo/contract/access";
import { agentCatalog, WRITE_ONLY_MASK } from "@repo/contract/agent-catalog";
import type { ApprovalRequesterKind } from "@repo/contract/approval/approval-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { pendingApproval } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";
import { call, getRouter, Procedure } from "@orpc/server";

import { authenticateApiKey } from "../api-keys/api-key-auth";
import { createApiKey, revokeApiKey } from "../api-keys/api-keys";
import { sealSecret } from "../crypto/secret-box";
import { featureRouters } from "../feature-routers";
import type { ORPCContext, RequestPrincipal } from "../orpc-context";
import { appRouter } from "../root-router";
import { copilotPrincipal } from "../testing/agent-sessions";
import { heldAs } from "../testing/approvals";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { approvalInputAad, hashApprovalInput, toolDeclaring } from "./approval-requests";

/**
 * The approvals gate and namespace: who is held and who runs, what an approval stores (sealed,
 * hashed, its secrets masked for people), who may approve, the replay as the one that asked with
 * exactly the input it stored, and expiry.
 */

describe("the approvals gate's lookups", () => {
  test("each irreversible agent tool is found by the access its router procedure declares, and can be replayed", () => {
    const irreversible = agentCatalog().filter((tool) => isIrreversible(tool.access));
    assert.ok(irreversible.length > 0);
    for (const tool of irreversible) {
      const where = tool.path.join(".");
      const procedure = getRouter(appRouter, tool.path);
      assert.ok(procedure instanceof Procedure, where);
      const declared = getAccess(procedure);
      assert.ok(declared, where);
      assert.equal(toolDeclaring(declared), tool, where);
      assert.ok(getRouter(featureRouters, tool.path) instanceof Procedure, where);
    }
  });

  test("an input hashes alike whatever the order of its keys, and apart from any other", () => {
    const reordered = Object.fromEntries([
      [
        "b",
        {
          c: [
            1,
            Object.fromEntries([
              ["e", 3],
              ["d", 2],
            ]),
          ],
        },
      ],
      ["a", 1],
    ]);
    assert.equal(
      hashApprovalInput({ a: 1, b: { c: [1, { d: 2, e: 3 }] } }),
      hashApprovalInput(reordered),
    );
    assert.notEqual(hashApprovalInput({ a: 1 }), hashApprovalInput({ a: 2 }));
    assert.notEqual(hashApprovalInput({ a: [1, 2] }), hashApprovalInput({ a: [2, 1] }));
  });
});

const sessionOf = (userId: string): RequestPrincipal => ({
  kind: "session",
  session: fakeSession({ userId }),
});

/** The API as the person `userId`, signed in. */
const as = (userId: string) => routerClientFor(sessionOf(userId));

const storedRow = async (id: string) => {
  const row = await db.query.pendingApproval.findFirst({ where: { id } });
  assert.ok(row, `approval ${id}`);
  return row;
};

describe("approvals", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let adminId = "";
  let memberId = "";

  /** A new admin key of the owner, as a request with it carries it. */
  const ownersKey = async (name: string) => {
    const { apiKey, token } = await createApiKey(fixture.workspace, { name, scope: "admin" });
    const found = await authenticateApiKey(token);
    assert.ok(found.ok, name);
    const principal: RequestPrincipal = { key: found.key, kind: "api_key" };
    return { id: apiKey.id, principal };
  };

  /** A rename the owner's new key `name` asked for, held. */
  const heldRename = async (keyName: string, name: string) => {
    const key = await ownersKey(keyName);
    const approval = await heldAs(
      routerClientFor(key.principal).workspace.rename({ name, workspace: fixture.slug }),
    );
    return { approval, key };
  };

  const workspaceName = async () => {
    const { workspace } = await as(fixture.userId).workspace.get({ workspace: fixture.slug });
    return workspace.name;
  };

  before(async () => {
    fixture = await createTestWorkspace("Rae");
    adminId = await addMember(fixture.organizationId, "admin", "Ada");
    memberId = await addMember(fixture.organizationId, "member", "Mo");
  });

  after(async () => {
    await fixture.remove();
    await db.delete(user).where(eq(user.id, adminId));
    await db.delete(user).where(eq(user.id, memberId));
    await closeTestPools();
  });

  test("a person signed in makes an irreversible change; a key, an app and the copilot wait for approval", async () => {
    const renamed = await as(fixture.userId).workspace.rename({
      name: "Rae's renamed",
      workspace: fixture.slug,
    });
    assert.equal(renamed.workspace.name, "Rae's renamed");
    const { principal: key } = await ownersKey("Rename script");
    const copilot = await copilotPrincipal(fixture.organizationId, fixture.userId, "owner");
    const askers: { kind: ApprovalRequesterKind; label: string; principal: RequestPrincipal }[] = [
      { kind: "api_key", label: "Rename script", principal: key },
      {
        kind: "oauth",
        label: "Claude via Rae",
        principal: {
          grant: {
            consentId: randomUUID(),
            name: "Claude via Rae",
            organizationId: fixture.organizationId,
            role: "owner",
            scope: "admin",
            userId: fixture.userId,
          },
          kind: "oauth",
        },
      },
      { kind: "copilot", label: "Copilot via Rae", principal: copilot },
    ];
    for (const { kind, label, principal } of askers) {
      const name = `Renamed by ${kind}`;
      const held = await heldAs(
        routerClientFor(principal).workspace.rename({ name, workspace: fixture.slug }),
      );
      assert.match(held.summary, /^Rename the workspace/u, kind);
      const row = await storedRow(held.id);
      assert.deepEqual(
        [row.procedure, row.requesterKind, row.requesterLabel, row.status],
        ["workspace.rename", kind, label, "pending"],
      );
      assert.equal(row.inputHash, hashApprovalInput({ name }), kind);
      assert.doesNotMatch(row.input, /Renamed by/u, "the input is sealed");
      assert.equal(row.agentSessionId, kind === "copilot" ? copilot.agentSessionId : null);
    }
    assert.equal(await workspaceName(), "Rae's renamed", "nothing an agent asked for ran");
  });

  test("an approval shows people a call's secrets masked, and stores none in the clear", async () => {
    const { principal } = await ownersKey("Secrets script");
    const secret = `sk-test-${randomUUID()}`;
    const held = await heldAs(
      routerClientFor(principal).plugins.setSecrets({
        pluginId: "web-search",
        secrets: { exaApiKey: secret },
        workspace: fixture.slug,
      }),
    );
    assert.doesNotMatch(held.summary, new RegExp(secret, "u"));
    const row = await storedRow(held.id);
    assert.doesNotMatch(JSON.stringify(row), new RegExp(secret, "u"));
    const { approval } = await as(fixture.userId).approvals.get({
      approval: held.id,
      workspace: fixture.slug,
    });
    assert.deepEqual(approval.input, {
      pluginId: "web-search",
      secrets: { exaApiKey: WRITE_ONLY_MASK },
    });
  });

  test("owners and admins approve: it runs as the one that asked, and only it reads the answer", async () => {
    const { approval, key } = await heldRename("Approved script", "Approved name");
    const listed = await as(adminId).approvals.list({ status: "pending", workspace: fixture.slug });
    const shown = listed.approvals.find((one) => one.id === approval.id);
    assert.deepEqual(
      [shown?.canApprove, shown?.canReject, shown?.requester],
      [true, true, { kind: "api_key", label: "Approved script" }],
    );
    const asMember = await as(memberId).approvals.get({
      approval: approval.id,
      workspace: fixture.slug,
    });
    assert.deepEqual([asMember.approval.canApprove, asMember.approval.canReject], [false, false]);
    await assert.rejects(
      as(memberId).approvals.approve({ approval: approval.id, workspace: fixture.slug }),
      {
        code: "FORBIDDEN",
        message:
          "Only workspace owners and admins can approve changes agents ask for. Ask an owner or admin.",
      },
    );
    await assert.rejects(
      routerClientFor(key.principal).approvals.approve({
        approval: approval.id,
        workspace: fixture.slug,
      }),
      { code: "FORBIDDEN" },
      "an agent never approves",
    );

    const approved = await as(adminId).approvals.approve({
      approval: approval.id,
      workspace: fixture.slug,
    });
    assert.deepEqual(
      [approved.approval.status, approved.approval.decidedByName, approved.approval.error],
      ["approved", "Ada", null],
    );
    assert.equal(approved.approval.result, null, "the approver doesn't read the answer");
    assert.equal(await workspaceName(), "Approved name");
    const asked = await routerClientFor(key.principal).approvals.get({
      approval: approval.id,
      workspace: fixture.slug,
    });
    assert.deepEqual(asked.approval.result, {
      workspace: {
        id: fixture.organizationId,
        name: "Approved name",
        role: "owner",
        slug: fixture.slug,
      },
    });
    await assert.rejects(
      as(fixture.userId).approvals.approve({ approval: approval.id, workspace: fixture.slug }),
      { code: "CONFLICT", message: "This change was already approved." },
    );
  });

  test("an agent's approved change answers only the session that asked, not another of its person's", async () => {
    const asking = await copilotPrincipal(fixture.organizationId, fixture.userId, "owner");
    const other = await copilotPrincipal(fixture.organizationId, fixture.userId, "owner");
    const held = await heldAs(
      routerClientFor(asking).workspace.rename({ name: "Session name", workspace: fixture.slug }),
    );
    await as(fixture.userId).approvals.approve({ approval: held.id, workspace: fixture.slug });
    const resultAs = async (principal: RequestPrincipal) => {
      const client = routerClientFor(principal);
      const { approval } = await client.approvals.get({
        approval: held.id,
        workspace: fixture.slug,
      });
      const { approvals } = await client.approvals.list({ workspace: fixture.slug });
      return [approval.result, approvals.find((one) => one.id === held.id)?.result];
    };
    const [got, listed] = await resultAs(asking);
    assert.notEqual(got, null, "the session that asked reads the answer");
    assert.deepEqual(listed, got);
    assert.deepEqual(
      await resultAs(other),
      [null, null],
      "another session of the same person doesn't",
    );
  });

  test("an owner-only change waits for an owner; a rejected one never runs", async () => {
    const { principal } = await ownersKey("Doomsday script");
    const held = await heldAs(
      routerClientFor(principal).workspace.delete({
        confirmName: await workspaceName(),
        workspace: fixture.slug,
      }),
    );
    const { approval } = await as(adminId).approvals.get({
      approval: held.id,
      workspace: fixture.slug,
    });
    assert.deepEqual([approval.canApprove, approval.canReject], [false, true]);
    await assert.rejects(
      as(adminId).approvals.approve({ approval: held.id, workspace: fixture.slug }),
      {
        code: "FORBIDDEN",
        message: "You can't approve this change. Only a workspace owner can do this.",
      },
    );
    const rejected = await as(adminId).approvals.reject({
      approval: held.id,
      workspace: fixture.slug,
    });
    assert.deepEqual(
      [rejected.approval.status, rejected.approval.decidedByName],
      ["rejected", "Ada"],
    );
    await assert.rejects(
      as(fixture.userId).approvals.approve({ approval: held.id, workspace: fixture.slug }),
      { code: "CONFLICT", message: "This change was rejected." },
    );
    assert.ok(await workspaceName(), "the workspace is still there");
  });

  test("an approval runs only the input it stored: a changed hash or envelope is refused", async () => {
    const { approval } = await heldRename("Tampered script", "Tampered name");
    const unchanged = await workspaceName();
    const refusal = {
      code: "CONFLICT",
      message: "This approval's change can't be read back as it was asked for, so it can't run.",
    };
    await db
      .update(pendingApproval)
      .set({ inputHash: hashApprovalInput({ name: "Something else" }) })
      .where(eq(pendingApproval.id, approval.id));
    const approve = () =>
      as(fixture.userId).approvals.approve({ approval: approval.id, workspace: fixture.slug });
    await assert.rejects(approve(), refusal, "another hash");

    const other = await heldRename("Other script", "Other name");
    const otherRow = await storedRow(other.approval.id);
    await db
      .update(pendingApproval)
      .set({ input: otherRow.input, inputHash: otherRow.inputHash })
      .where(eq(pendingApproval.id, approval.id));
    await assert.rejects(approve(), refusal, "another approval's envelope");

    const swapped = { name: "Swapped name" };
    await db
      .update(pendingApproval)
      .set({
        input: sealSecret(
          JSON.stringify(swapped),
          approvalInputAad(fixture.organizationId, approval.id),
        ),
      })
      .where(eq(pendingApproval.id, approval.id));
    await assert.rejects(approve(), refusal, "another input under the stored hash");
    assert.equal(await workspaceName(), unchanged);

    const procedure = getRouter(appRouter, ["workspace", "rename"]);
    assert.ok(procedure instanceof Procedure);
    const context: ORPCContext = {
      approval: { id: approval.id, inputHash: otherRow.inputHash, procedure: "workspace.rename" },
      headers: new Headers(),
      principal: other.key.principal,
    };
    await assert.rejects(
      call(procedure, { name: "Not what was approved", workspace: fixture.slug }, { context }),
      { code: "FORBIDDEN", message: "An approval runs only the change it approved." },
    );
  });

  test("an approval the one that asked can no longer act on is refused; a change that fails says why", async () => {
    const revoked = await heldRename("Revoked script", "Never applied");
    await revokeApiKey(fixture.workspace, revoked.key.id);
    await assert.rejects(
      as(fixture.userId).approvals.approve({
        approval: revoked.approval.id,
        workspace: fixture.slug,
      }),
      {
        code: "CONFLICT",
        message: "Revoked script can no longer make this change: This API key has been revoked.",
      },
    );

    const { principal } = await ownersKey("Confused script");
    const held = await heldAs(
      routerClientFor(principal).apiKeys.revoke({ key: "No such key", workspace: fixture.slug }),
    );
    const ran = await as(fixture.userId).approvals.approve({
      approval: held.id,
      workspace: fixture.slug,
    });
    assert.equal(ran.approval.status, "approved");
    assert.ok(ran.approval.error, "the failure is recorded");
  });

  test("a pending approval expires after its time: listed as expired, and no longer decided", async () => {
    const { approval } = await heldRename("Slow script", "Too late");
    await db
      .update(pendingApproval)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(pendingApproval.id, approval.id));
    const ids = async (status: "expired" | "pending") => {
      const listed = await as(fixture.userId).approvals.list({ status, workspace: fixture.slug });
      return listed.approvals.map((one) => one.id);
    };
    const expiredIds = await ids("expired");
    const pendingIds = await ids("pending");
    assert.ok(expiredIds.includes(approval.id));
    assert.equal(pendingIds.includes(approval.id), false);
    const expired = {
      code: "CONFLICT",
      message: "This approval expired: ask the agent to make the change again.",
    };
    await assert.rejects(
      as(fixture.userId).approvals.approve({ approval: approval.id, workspace: fixture.slug }),
      expired,
    );
    await assert.rejects(
      as(fixture.userId).approvals.reject({ approval: approval.id, workspace: fixture.slug }),
      expired,
    );
    const { approval: shown } = await as(fixture.userId).approvals.get({
      approval: approval.id,
      workspace: fixture.slug,
    });
    assert.deepEqual([shown.status, shown.canApprove, shown.canReject], ["expired", false, false]);
  });
});
