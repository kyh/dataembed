import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { call, getRouter, ORPCError, Procedure } from "@orpc/server";
import { getAccess, isIrreversible } from "@repo/contract/access";
import type { CredentialKind } from "@repo/contract/access";
import { agentCatalog, WRITE_ONLY_MASK } from "@repo/contract/agent-catalog";
import type { Approval } from "@repo/contract/approval/approval-schema";
import { APPROVAL_STATUSES, hasRun } from "@repo/contract/approval/approval-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { approvals } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";

import { authenticateApiKey } from "../api-key/api-key-auth.ts";
import { createApiKey, revokeApiKey } from "../api-key/api-keys.ts";
import { sealSecret } from "../crypto/secret-box.ts";
import { featureRouters } from "../feature-routers.ts";
import { getObject } from "../object/objects.ts";
import type { ORPCContext, RequestPrincipal } from "../orpc-context.ts";
import { appRouter } from "../root-router.ts";
import { agentPrincipal } from "../testing/agent-sessions.ts";
import { approvedRun, failureOf, heldAs } from "../testing/approvals.ts";
import { connectTestApp } from "../testing/connected-apps.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { checkNameOf, violatesCheck } from "../testing/errors.ts";
import { createRecord, fieldId } from "../testing/records.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { fakeSession } from "../testing/session.ts";
import { sourceConnection } from "../testing/source-database.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
  setMemberRole,
} from "../testing/workspace.fixture.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import { toolDeclaring } from "./approval-requests.ts";
import { hashApprovalInput } from "./approval-state.ts";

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
    const reordered = Object.fromEntries<JsonValue>([
      [
        "b",
        {
          c: [
            1,
            Object.fromEntries<JsonValue>([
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

const sessionOf = (userId: string, name?: string) =>
  ({
    kind: "user",
    session: fakeSession({ name, userId }),
  }) satisfies RequestPrincipal;

const as = (userId: string, name?: string) => routerClientFor(sessionOf(userId, name));

const decideOf = (approval: Approval) =>
  approval.status === "pending" ? approval.decide : assert.fail(`${approval.status}, not pending`);

const runOf = (approval: Approval) =>
  hasRun(approval) ? approval.run : assert.fail(`${approval.status}, not run`);

const refusedWith = (verdict: { ok: true } | { ok: false; reason: string }) =>
  verdict.ok ? assert.fail("offered, not refused") : verdict.reason;

const storedRow = async (id: string) => {
  const row = await db.query.approvals.findFirst({ where: { id } });
  assert.ok(row, `approval ${id}`);

  return row;
};

describe("approvals", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let adminId = "";
  let memberId = "";

  const ownersKey = async (name: string) => {
    const { apiKey, token } = await createApiKey(fixture.workspace, { name, scope: "admin" });
    const found = await authenticateApiKey(token);
    assert.ok(found.ok, name);
    const principal: RequestPrincipal = { key: found.key, kind: "api_key" };

    return { id: apiKey.id, principal };
  };

  const heldRename = async (keyName: string, name: string) => {
    const key = await ownersKey(keyName);

    const approval = await heldAs(
      routerClientFor(key.principal).workspaces.setName({ name, workspace: fixture.slug }),
    );

    return { approval, key };
  };

  const workspaceName = async () => {
    const { workspace } = await as(fixture.userId).workspaces.get({ workspace: fixture.slug });

    return workspace.name;
  };

  const heldAndStored = async (name: string, fields: Partial<typeof approvals.$inferInsert>) => {
    const { approval } = await heldRename(`${name} script`, name);
    await db.update(approvals).set(fields).where(eq(approvals.id, approval.id));

    return approval.id;
  };

  before(async () => {
    fixture = await createTestWorkspace("Rae");
    adminId = await addMember(fixture.workspaceId, "admin", "Ada");
    memberId = await addMember(fixture.workspaceId, "member", "Mo");
  });

  after(async () => {
    await fixture.remove();
    await db.delete(users).where(eq(users.id, adminId));
    await db.delete(users).where(eq(users.id, memberId));
    await closeTestPools();
  });

  test("a person signed in makes an irreversible change; a key, an app and the copilot wait for approval", async () => {
    const renamed = await as(fixture.userId).workspaces.setName({
      name: "Rae's renamed",
      workspace: fixture.slug,
    });

    assert.equal(renamed.workspace.name, "Rae's renamed");
    const { id: keyId, principal: key } = await ownersKey("Rename script");
    const copilot = await agentPrincipal(fixture.workspaceId, fixture.userId, "owner");
    const app = await connectTestApp(fixture, "Claude via Rae");

    const askers: { kind: CredentialKind; label: string; principal: RequestPrincipal }[] = [
      { kind: "api_key", label: "Rename script", principal: key },
      { kind: "connected_app", label: "Claude via Rae", principal: app.principal },
      { kind: "agent_session", label: "Copilot via Rae", principal: copilot },
    ];

    await runInOrder(askers, async ({ kind, label, principal }) => {
      const name = `Renamed by ${kind}`;

      const held = await heldAs(
        routerClientFor(principal).workspaces.setName({ name, workspace: fixture.slug }),
      );

      assert.match(held.summary, /^Rename the workspace/u, kind);
      const row = await storedRow(held.id);
      assert.deepEqual(
        [row.procedure, row.requesterKind, row.requesterLabel, row.status],
        ["workspaces.setName", kind, label, "pending"],
      );
      assert.equal(row.inputHash, hashApprovalInput({ name }), kind);
      assert.doesNotMatch(row.input, /Renamed by/u, "the input is sealed");
      assert.deepEqual(
        [row.agentSessionId, row.apiKeyId, row.connectedAppId, row.userId],
        [
          kind === "agent_session" ? copilot.agentSessionId : null,
          kind === "api_key" ? keyId : null,
          kind === "connected_app" ? app.connectedAppId : null,
          kind === "agent_session" ? fixture.userId : null,
        ],
        "who asked, by their own row",
      );
      assert.equal(
        row.requesterScope,
        kind === "connected_app" ? "admin" : null,
        "an app's scope as it asked",
      );
    });

    assert.equal(await workspaceName(), "Rae's renamed", "nothing an agent asked for ran");
    await app.remove();
    await assert.rejects(
      routerClientFor(key).workspaces.setName({ name: "a".repeat(61), workspace: fixture.slug }),
      { code: "BAD_REQUEST" },
    );
  });

  test("a repeat of a call still waiting answers its approval; once decided or expired, it asks again", async () => {
    const key = await ownersKey("Repeat script");
    const other = await ownersKey("Other repeat script");

    const askAs = async (principal: RequestPrincipal, name: string) => {
      const held = await heldAs(
        routerClientFor(principal).workspaces.setName({ name, workspace: fixture.slug }),
      );

      return held.id;
    };

    const ask = async (name = "Repeated name") => await askAs(key.principal, name);

    const [first, raced] = await Promise.all([ask(), ask()]);
    assert.equal(raced, first, "two at once wait as one");
    assert.equal(await ask(), first, "a repeat answers the approval waiting");

    const asked = await db.query.approvals.findMany({ where: { apiKeyId: key.id } });
    assert.deepEqual(
      asked.map((row) => row.id),
      [first],
    );

    assert.notEqual(await ask("Another name"), first, "another input asks apart");
    assert.notEqual(
      await askAs(other.principal, "Repeated name"),
      first,
      "another requester asks apart",
    );

    await as(adminId).approvals.reject({ approvalId: first, workspace: fixture.slug });
    const afterReject = await ask();
    assert.notEqual(afterReject, first, "a rejected call asks again");

    await db
      .update(approvals)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(approvals.id, afterReject));

    assert.notEqual(await ask(), afterReject, "an expired call asks again");
  });

  test("an approval shows people a call's secrets masked, and stores none in the clear", async () => {
    const { principal } = await ownersKey("Secrets script");
    const secret = `pw-test-${randomUUID()}`;

    const connection = {
      database: "crm",
      host: "db.example.com",
      password: secret,
      username: "crm",
    };

    const held = await heldAs(
      routerClientFor(principal).dataSources.connect({
        connection,
        name: "Secrets",
        workspace: fixture.slug,
      }),
    );

    assert.doesNotMatch(held.summary, new RegExp(secret, "u"));
    const row = await storedRow(held.id);
    assert.doesNotMatch(JSON.stringify(row), new RegExp(secret, "u"));

    const { approval } = await as(fixture.userId).approvals.get({
      approvalId: held.id,
      workspace: fixture.slug,
    });

    assert.deepEqual(approval.input, {
      connection: { ...connection, password: WRITE_ONLY_MASK },
      name: "Secrets",
    });
  });

  test("owners and admins approve: it runs as the one that asked, and only it reads the answer", async () => {
    const { approval, key } = await heldRename("Approved script", "Approved name");
    const listed = await as(adminId).approvals.list({ status: "pending", workspace: fixture.slug });
    const shown = listed.approvals.find((one) => one.id === approval.id);
    assert.ok(shown, "listed");
    assert.deepEqual(
      [decideOf(shown), shown.requester],
      [
        { approve: { ok: true }, reject: { ok: true } },
        { kind: "api_key", label: "Approved script" },
      ],
    );

    const asMember = await as(memberId).approvals.get({
      approvalId: approval.id,
      workspace: fixture.slug,
    });

    await assert.rejects(
      as(memberId).approvals.approve({ approvalId: approval.id, workspace: fixture.slug }),
      {
        code: "FORBIDDEN",
        message: refusedWith(decideOf(asMember.approval).approve),
      },
      "a member is refused in the words their card shows",
    );
    await assert.rejects(
      routerClientFor(key.principal).approvals.approve({
        approvalId: approval.id,
        workspace: fixture.slug,
      }),
      { code: "FORBIDDEN" },
      "an agent never approves",
    );

    const approved = await as(adminId, "Ada").approvals.approve({
      approvalId: approval.id,
      workspace: fixture.slug,
    });

    assert.deepEqual(
      [approved.approval.status, approved.approval.decidedByName, approved.approval.run],
      ["approved", "Ada", { outcome: null, state: "succeeded" }],
      "the approver doesn't read the answer",
    );
    assert.equal(await workspaceName(), "Approved name");

    const asked = await routerClientFor(key.principal).approvals.get({
      approvalId: approval.id,
      workspace: fixture.slug,
    });

    assert.deepEqual(runOf(asked.approval), {
      outcome: null,
      result: {
        workspace: {
          id: fixture.workspaceId,
          name: "Approved name",
          role: "owner",
          slug: fixture.slug,
        },
      },
      state: "succeeded",
    });
    await assert.rejects(
      as(fixture.userId).approvals.approve({ approvalId: approval.id, workspace: fixture.slug }),
      { code: "CONFLICT", message: "This change was already approved." },
    );
  });

  test("an owner-only change waits for an owner; a rejected one never runs", async () => {
    const { principal } = await ownersKey("Doomsday script");

    const held = await heldAs(
      routerClientFor(principal).workspaces.delete({
        confirmName: await workspaceName(),
        workspace: fixture.slug,
      }),
    );

    const { approval } = await as(adminId).approvals.get({
      approvalId: held.id,
      workspace: fixture.slug,
    });

    await assert.rejects(
      as(adminId).approvals.approve({ approvalId: held.id, workspace: fixture.slug }),
      { code: "FORBIDDEN", message: refusedWith(decideOf(approval).approve) },
    );

    const rejected = await as(adminId, "Ada").approvals.reject({
      approvalId: held.id,
      workspace: fixture.slug,
    });

    assert.deepEqual(
      [rejected.approval.status, rejected.approval.decidedByName],
      ["rejected", "Ada"],
    );
    await assert.rejects(
      as(fixture.userId).approvals.approve({ approvalId: held.id, workspace: fixture.slug }),
      { code: "CONFLICT", message: "This change was rejected." },
    );
    assert.ok(await workspaceName(), "the workspace is still there");
  });

  test("a replay runs only the input its approval stored", async () => {
    const { approval } = await heldRename("Tampered script", "Tampered name");
    const other = await heldRename("Other script", "Other name");
    const otherRow = await storedRow(other.approval.id);
    const procedure = getRouter(appRouter, ["workspaces", "setName"]);
    assert.ok(procedure instanceof Procedure);

    const context: ORPCContext = {
      approval: { id: approval.id, inputHash: otherRow.inputHash, procedure: "workspaces.setName" },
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

    const { approval: shown } = await as(fixture.userId).approvals.get({
      approvalId: revoked.approval.id,
      workspace: fixture.slug,
    });

    assert.deepEqual(decideOf(shown).approve, {
      ok: false,
      reason: "Revoked script can't make this change: This API key has been revoked.",
    });
    await assert.rejects(
      as(fixture.userId).approvals.approve({
        approvalId: revoked.approval.id,
        workspace: fixture.slug,
      }),
      {
        code: "CONFLICT",
        message: "Revoked script can't make this change: This API key has been revoked.",
      },
    );

    const { principal } = await ownersKey("Confused script");

    const ran = await approvedRun(
      as(fixture.userId),
      fixture.slug,
      routerClientFor(principal).apiKeys.revoke({ key: "No such key", workspace: fixture.slug }),
    );

    assert.equal(failureOf(ran), 'No API key named "No such key" in this workspace.');
  });

  test("an asker demoted while its call waits runs it at its role now, and is refused", async () => {
    const admin = sessionWorkspace({ id: adminId, name: "Ada" }, fixture.workspaceId, "admin");
    const { token } = await createApiKey(admin, { name: "Ada's script", scope: "admin" });
    const found = await authenticateApiKey(token);
    assert.ok(found.ok);

    const held = await heldAs(
      routerClientFor({ key: found.key, kind: "api_key" }).dataSources.connect({
        ...(await sourceConnection("demoted_admin_probe")),
        name: "Demoted admin's source",
        workspace: fixture.slug,
      }),
    );

    await setMemberRole(fixture.workspaceId, adminId, "member");

    try {
      const { approval } = await as(fixture.userId).approvals.approve({
        approvalId: held.id,
        workspace: fixture.slug,
      });

      assert.equal(
        failureOf(approval),
        "Only workspace owners and admins can do this. Ask an owner or admin.",
      );

      const { dataSources } = await as(fixture.userId).dataSources.list({
        workspace: fixture.slug,
      });

      assert.ok(dataSources.every(({ name }) => name !== "Demoted admin's source"));
    } finally {
      await setMemberRole(fixture.workspaceId, adminId, "admin");
    }
  });

  test("a held record delete names its records, and its run says what it came to", async () => {
    await connectSalesSample(fixture.workspaceId);
    const companies = await getObject(fixture.workspace, "companies");

    const { record } = await createRecord(fixture.workspace, {
      object: "companies",
      values: { [fieldId(companies, "name")]: "Acme" },
    });

    const { principal } = await ownersKey("Cleanup script");

    const deleting = async (recordIds: string[]) =>
      await routerClientFor(principal).records.delete({
        object: "companies",
        recordIds,
        workspace: fixture.slug,
      });

    const nobody = randomUUID();
    const held = await heldAs(deleting([record.id, nobody]));
    const { approvals: listed } = await as(memberId).approvals.list({ workspace: fixture.slug });
    assert.equal(
      listed.find((approval) => approval.id === held.id)?.affectedRecords,
      `Acme; not found: ${nobody}`,
    );
    const stored = await storedRow(held.id);
    assert.doesNotMatch(stored.affectedRecords ?? "", /Acme/u, "stored sealed");

    const { approval: ran } = await as(fixture.userId).approvals.approve({
      approvalId: held.id,
      workspace: fixture.slug,
    });

    assert.deepEqual(runOf(ran), { outcome: "Deleted 1 record.", state: "succeeded" });
    const onNothing = await approvedRun(as(fixture.userId), fixture.slug, deleting([record.id]));
    assert.equal(onNothing.affectedRecords, `not found: ${record.id}`);
    assert.deepEqual(onNothing.run, {
      outcome: "Deleted nothing: none of the records was there anymore.",
      state: "succeeded",
    });
  });

  test("each status filter lists exactly the approvals that read as that status", async () => {
    const now = Date.now();
    const decided = new Date(now);
    const fresh = await heldRename("Fresh script", "Fresh");
    const sealed = await sealSecret("{}", "elsewhere");

    const ids = {
      allowed: await heldAndStored("Allowed", { decidedAt: decided, status: "allowed" }),
      answered: await heldAndStored("Answered", {
        decidedAt: decided,
        result: sealed,
        status: "approved",
      }),
      failed: await heldAndStored("Failed", {
        decidedAt: decided,
        error: "Boom",
        status: "approved",
      }),
      fresh: fresh.approval.id,
      lapsed: await heldAndStored("Lapsed", { expiresAt: new Date(now - 1000) }),
      rejected: await heldAndStored("Rejected", { decidedAt: decided, status: "rejected" }),
      running: await heldAndStored("Running", { decidedAt: decided, status: "approved" }),
      stale: await heldAndStored("Stale", {
        decidedAt: new Date(now - 6 * 60_000),
        status: "approved",
      }),
    };

    const client = as(fixture.userId);
    const { approvals: listed } = await client.approvals.list({ workspace: fixture.slug });

    const readAs = (id: string) => {
      const found = listed.find((one) => one.id === id);
      assert.ok(found, id);

      return hasRun(found) ? `${found.status}:${found.run.state}` : found.status;
    };

    assert.deepEqual(
      Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, readAs(id)])),
      {
        allowed: "allowed:running",
        answered: "approved:succeeded",
        failed: "approved:failed",
        fresh: "pending",
        lapsed: "expired",
        rejected: "rejected",
        running: "approved:running",
        stale: "approved:unknown",
      },
    );
    const firstDecided = listed.findIndex((one) => one.status !== "pending");
    assert.ok(
      listed.slice(firstDecided).every((one) => one.status !== "pending"),
      "the ones waiting lead the list, however old",
    );

    assert.deepEqual(await client.approvals.pendingCount({ workspace: fixture.slug }), {
      count: listed.filter((one) => one.status === "pending").length,
    });

    await runInOrder(APPROVAL_STATUSES, async (status) => {
      const filtered = await client.approvals.list({ status, workspace: fixture.slug });
      assert.deepEqual(
        filtered.approvals.map((one) => one.id),
        listed.filter((one) => one.status === status).map((one) => one.id),
        status,
      );
    });

    const expired = {
      code: "CONFLICT",
      message: "This approval expired: ask the agent to make the change again.",
    };

    await assert.rejects(
      client.approvals.approve({ approvalId: ids.lapsed, workspace: fixture.slug }),
      expired,
    );
    await assert.rejects(
      client.approvals.reject({ approvalId: ids.lapsed, workspace: fixture.slug }),
      expired,
    );
  });

  test("the store refuses rows no transition writes", async () => {
    const sealed = await sealSecret("{}", "elsewhere");

    const refused: [string, Partial<typeof approvals.$inferInsert>][] = [
      ["decision", { status: "approved" }],
      ["decision", { status: "allowed" }],
      ["result", { decidedAt: new Date(), error: "Boom", status: "rejected" }],
      ["result", { decidedAt: new Date(), error: "Boom", result: sealed, status: "approved" }],
      ["run_outcome", { decidedAt: new Date(), outcome: "Renamed.", status: "approved" }],
      ["requester", { requesterKind: "connected_app" }],
      ["requester", { requesterScope: "admin" }],
      ["requester", { agentSessionId: randomUUID() }],
      ["requester", { connectedAppId: randomUUID() }],
      ["requester", { userId: fixture.userId }],
    ];

    await runInOrder(refused, async ([purpose, fields]) => {
      const constraint = checkNameOf(approvals, purpose);
      await assert.rejects(heldAndStored("Refused", fields), violatesCheck(constraint), constraint);
    });
  });

  test("two people deciding at once: one wins, the other hears what won", async () => {
    const { approval } = await heldRename("Raced script", "Raced name");

    const decisions = await Promise.allSettled([
      as(fixture.userId).approvals.approve({ approvalId: approval.id, workspace: fixture.slug }),
      as(adminId).approvals.reject({ approvalId: approval.id, workspace: fixture.slug }),
    ]);

    const won = decisions.filter((decision) => decision.status === "fulfilled");
    const lost = decisions.filter((decision) => decision.status === "rejected");
    assert.equal(won.length, 1);
    assert.equal(lost.length, 1);
    const [winner] = won;
    const [loser] = lost;

    const message =
      winner?.value.approval.status === "approved"
        ? "This change was already approved."
        : "This change was rejected.";

    assert.ok(
      loser?.reason instanceof ORPCError &&
        loser.reason.code === "CONFLICT" &&
        loser.reason.message === message,
      String(loser?.reason),
    );
  });
});
